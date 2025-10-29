import { ContaContabil, LancamentoContabil, NaturezaConta, SaldosConta, MovimentacaoConta, Empresa, TipoConta, TipoDRE, TipoDFC } from '../types';

/**
 * Calculates the raw Debit - Credit balances for a given set of accounts and entries.
 * This serves as a reusable internal "single source of truth".
 * @returns A Map where key is account ID and value is the raw (Debit - Credit) balance.
 */
function calcularSaldosBrutos(planoDeContas: ContaContabil[], lancamentos: LancamentoContabil[]): Map<string, number> {
    const saldosBrutos = new Map<string, number>();
    planoDeContas.forEach(c => saldosBrutos.set(c.id, 0));

    lancamentos.forEach(lancamento => {
        // The caller is responsible for filtering (e.g., by isDeleted)
        lancamento.partidas.forEach(partida => {
            const conta = planoDeContas.find(c => c.id === partida.contaId);
            if (conta && conta.tipo === TipoConta.ANALITICA) {
                const saldoAtual = saldosBrutos.get(partida.contaId) || 0;
                const valor = partida.tipo === 'D' ? partida.valor : -partida.valor;
                saldosBrutos.set(partida.contaId, saldoAtual + valor);
            }
        });
    });
    return saldosBrutos;
}


export function getValoresDRE(planoDeContas: ContaContabil[], saldosBrutos: Map<string, number>) {
    // Expects 'saldosBrutos' to be the raw (Debit - Credit) map.
    // Standard Revenues will have negative balances; Deductions, Expenses, & Costs will have positive balances.
    const dre = {
        receitaBruta: 0,
        deducoes: 0,
        custos: 0,
        despesasOperacionais: 0,
        receitasFinanceiras: 0,
        despesasFinanceiras: 0,
        outrasReceitas: 0,
        outrasDespesas: 0,
        irCsll: 0,
    };

    planoDeContas.forEach(conta => {
        if (conta.tipo === TipoConta.ANALITICA && conta.tipoDRE) {
            const saldo = saldosBrutos.get(conta.id) || 0;
            let valorEfetivo = saldo;

            // Standard revenues have a credit nature, so their raw D-C balance is negative.
            // For the DRE formula (Revenue - Cost), we need the revenue amount as a positive number.
            if (conta.natureza === NaturezaConta.RECEITA && !conta.isRedutora) {
                valorEfetivo *= -1;
            }
            // All other accounts (Deductions, Costs, Expenses) have a natural debit balance,
            // so their raw D-C balance is already a positive number, which is what we need to subtract.
            
            switch (conta.tipoDRE) {
                case TipoDRE.RECEITA_BRUTA: dre.receitaBruta += valorEfetivo; break;
                case TipoDRE.DEDUCAO_RECEITA: dre.deducoes += valorEfetivo; break;
                case TipoDRE.CUSTO_PRODUTO_SERVICO: dre.custos += valorEfetivo; break;
                case TipoDRE.DESPESA_OPERACIONAL: dre.despesasOperacionais += valorEfetivo; break;
                case TipoDRE.RECEITA_FINANCEIRA: dre.receitasFinanceiras += valorEfetivo; break;
                case TipoDRE.DESPESA_FINANCEIRA: dre.despesasFinanceiras += valorEfetivo; break;
                case TipoDRE.OUTRAS_RECEITAS: dre.outrasReceitas += valorEfetivo; break;
                case TipoDRE.OUTRAS_DESPESAS: dre.outrasDespesas += valorEfetivo; break;
                case TipoDRE.IR_CSLL: dre.irCsll += valorEfetivo; break;
            }
        }
    });

    const receitaLiquida = dre.receitaBruta - dre.deducoes;
    const lucroBruto = receitaLiquida - dre.custos;
    const resultadoOperacional = lucroBruto - dre.despesasOperacionais;
    const resultadoAntesIR = resultadoOperacional + dre.receitasFinanceiras - dre.despesasFinanceiras + dre.outrasReceitas - dre.outrasDespesas;
    const lucroLiquido = resultadoAntesIR - dre.irCsll;

    return { ...dre, receitaLiquida, lucroBruto, resultadoOperacional, resultadoAntesIR, lucroLiquido };
}


export function calcularSaldos(
  planoDeContas: ContaContabil[],
  lancamentos: LancamentoContabil[] // Expects all non-deleted lancamentos
): Map<string, number> {
  const apuracaoJaRealizada = lancamentos.some(l => l.isEncerramento);

  // Step 1: Calculate the raw balance (Debit - Credit) for every analytical account based on the provided entries.
  const saldosBrutos = calcularSaldosBrutos(planoDeContas, lancamentos);

  // Step 2: Prepare a map for presentation balances. Initialize all accounts to 0.
  const saldosApresentacao = new Map<string, number>();
  planoDeContas.forEach(c => saldosApresentacao.set(c.id, 0));
  
  // Step 3: Populate and format the balances for all ANALYTICAL accounts.
  // The value in this map must have the correct sign for aggregation (+ for normal, - for redutoras).
  planoDeContas.forEach(conta => {
    if (conta.tipo === TipoConta.ANALITICA) {
      const isPatrimonial = [NaturezaConta.ATIVO, NaturezaConta.PASSIVO, NaturezaConta.PL].includes(conta.natureza);
      
      if (isPatrimonial) {
        const saldoBruto = saldosBrutos.get(conta.id) || 0;
        
        if (conta.isRedutora) {
          // A redutora (e.g., de Ativo) has a credit balance, so saldoBruto (D-C) is negative.
          // We want it to be negative in the final map to subtract from its parent. So, no change.
          saldosApresentacao.set(conta.id, saldoBruto);
        } else if ([NaturezaConta.PASSIVO, NaturezaConta.PL].includes(conta.natureza)) {
          // A standard Passivo/PL has a credit balance, so saldoBruto (D-C) is negative.
          // We want to show it as a positive number for display, but for aggregation it should represent a credit.
          // Let's make all credit balances positive for display and handle redutoras during aggregation.
          // Correction: The simplest way is to ensure the sign is correct for direct summation.
          // Passivo/PL must add to the total, so their presentation value should be positive.
          saldosApresentacao.set(conta.id, -saldoBruto);
        } else { // Ativo
          // A standard Ativo has a debit balance, so saldoBruto (D-C) is positive.
          // We want to show it as a positive number. So, no change.
          saldosApresentacao.set(conta.id, saldoBruto);
        }
      } 
      // P&L accounts will remain 0, which is correct for the Balance Sheet.
    }
  });

  // Step 4: If the period is still open, we must simulate the closing of P&L accounts into Equity.
  if (!apuracaoJaRealizada) {
    const closedPeriods = new Set(lancamentos
        .map(l => l.periodoApuracao)
        .filter((p): p is string => !!p)
    );

    const lancamentosPeriodo = lancamentos.filter(l => {
        if (l.isEncerramento) return false;
        const lancamentoPeriodo = l.data.substring(0, 7);
        return !closedPeriods.has(lancamentoPeriodo);
    });
    
    const saldosBrutosPeriodo = calcularSaldosBrutos(planoDeContas, lancamentosPeriodo);
    const dre = getValoresDRE(planoDeContas, saldosBrutosPeriodo);
    const lucroLiquido = dre.lucroLiquido;

    const lucrosAccount = planoDeContas.find(c => c.codigo === '3.2.1.01'); // Lucros Acumulados
    if (lucrosAccount) {
        const saldoAtual = saldosApresentacao.get(lucrosAccount.id) || 0;
        // A profit increases Equity (positive value), a loss decreases it (negative value).
        saldosApresentacao.set(lucrosAccount.id, saldoAtual + lucroLiquido);
    }
  }

  // Step 5: Aggregate balances from children to parents, starting from the deepest accounts.
  const idToContaMap = new Map(planoDeContas.map(c => [c.id, c]));
  const contasPorProfundidade = planoDeContas
    .map(conta => {
      let profundidade = 0;
      let current = conta;
      while (current.paiId) {
        const pai = idToContaMap.get(current.paiId);
        if (!pai || profundidade > 50) { // Safety break for circular refs
          profundidade = 999;
          break;
        }
        current = pai;
        profundidade++;
      }
      return { ...conta, profundidade };
    })
    .sort((a, b) => b.profundidade - a.profundidade);

  contasPorProfundidade.forEach(conta => {
    if (conta.paiId) {
      const saldoFilho = saldosApresentacao.get(conta.id) || 0;
      const saldoPaiAtual = saldosApresentacao.get(conta.paiId) || 0;
      // Because redutoras now have a negative value, simple addition works correctly.
      saldosApresentacao.set(conta.paiId, saldoPaiAtual + saldoFilho);
    }
  });

  return saldosApresentacao;
}


export function getSaldoConta(
    contaId: string,
    lancamentos: LancamentoContabil[],
    planoDeContas: ContaContabil[]
): SaldosConta {
    const conta = planoDeContas.find(c => c.id === contaId);
    let totalDebitos = 0;
    let totalCreditos = 0;

    lancamentos.forEach(l => {
        if (l.isDeleted) return;
        l.partidas.forEach(p => {
            if (p.contaId === contaId) {
                if(p.tipo === 'D') totalDebitos += p.valor;
                if(p.tipo === 'C') totalCreditos += p.valor;
            }
        });
    });
    
    let saldoFinal = 0;
    if (conta) {
        let hasDebitNature = [NaturezaConta.ATIVO, NaturezaConta.DESPESA, NaturezaConta.CUSTO].includes(conta.natureza);
        if (conta.isRedutora) {
            hasDebitNature = !hasDebitNature;
        }

        if(hasDebitNature) {
            saldoFinal = totalDebitos - totalCreditos;
        } else {
            saldoFinal = totalCreditos - totalDebitos;
        }
    }

    return {
        saldoInicial: 0, // Simplified for this example
        totalDebitos,
        totalCreditos,
        saldoFinal
    };
}

export const formatCurrency = (value: number) => {
    if (isNaN(value)) return 'R$ 0,00';
    const val = Math.abs(value);
    const formatted = val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    return value < -0.001 ? `(${formatted})` : formatted;
};

export function calcularResultadoExercicio(empresa: Empresa): number {
    const closedPeriods = new Set(empresa.lancamentos
        .map(l => l.periodoApuracao)
        .filter((p): p is string => !!p)
    );

    const lancamentosPeriodoAtual = empresa.lancamentos.filter(l => {
        if (l.isDeleted || l.isEncerramento) return false;
        const lancamentoPeriodo = l.data.substring(0, 7);
        return !closedPeriods.has(lancamentoPeriodo);
    });
    
    const saldosBrutos = calcularSaldosBrutos(empresa.planoDeContas, lancamentosPeriodoAtual);
    const dre = getValoresDRE(empresa.planoDeContas, saldosBrutos);
    return dre.lucroLiquido;
}


export function getMovimentacaoContas(
  rootContaId: string,
  planoDeContas: ContaContabil[],
  lancamentos: LancamentoContabil[]
): MovimentacaoConta {
  const accountIds = new Set<string>();
  const accountsToProcess: string[] = [rootContaId];
  
  const processed = new Set<string>();

  while(accountsToProcess.length > 0) {
    const currentId = accountsToProcess.pop();
    if(currentId && !processed.has(currentId)) {
        processed.add(currentId);
        const conta = planoDeContas.find(c => c.id === currentId);
        if(conta && conta.tipo === TipoConta.ANALITICA) {
            accountIds.add(currentId);
        }
        planoDeContas.forEach(c => {
            if (c.paiId === currentId) {
                accountsToProcess.push(c.id);
            }
        });
    }
  }
  
  let totalDebitos = 0;
  let totalCreditos = 0;

  lancamentos.forEach(l => {
    if (l.isDeleted) return;
    l.partidas.forEach(p => {
      if (accountIds.has(p.contaId)) {
        if (p.tipo === 'D') totalDebitos += p.valor;
        if (p.tipo === 'C') totalCreditos += p.valor;
      }
    });
  });

  // Net change should always be D-C for consistency. The interpretation happens later.
  const netChange = totalDebitos - totalCreditos;

  return { totalDebitos, totalCreditos, netChange };
}

export function getVariacoesDFC(planoDeContas: ContaContabil[], lancamentos: LancamentoContabil[]) {
    const variacoes = {
        FCO: { total: 0, detalhe: [] as { nome: string, variacao: number }[] },
        FCI: { total: 0, detalhe: [] as { nome: string, variacao: number }[] },
        FCF: { total: 0, detalhe: [] as { nome: string, variacao: number }[] },
    };

    planoDeContas.forEach(conta => {
        // CRITICAL FIX: Only include BALANCE SHEET accounts in the variation calculation
        const isPatrimonial = [NaturezaConta.ATIVO, NaturezaConta.PASSIVO, NaturezaConta.PL].includes(conta.natureza);

        if (conta.tipo === TipoConta.ANALITICA && conta.tipoDFC !== TipoDFC.NAO_SE_APLICA && isPatrimonial) {
            const movimentacao = getMovimentacaoContas(conta.id, planoDeContas, lancamentos);
            let variacaoEfeitoCaixa = 0;
            
            // FCO: Working capital changes
            if(conta.tipoDFC === TipoDFC.FCO) {
                // An increase in an asset (positive netChange D-C) consumes cash (-).
                // An increase in a liability (negative netChange D-C) provides cash (+).
                variacaoEfeitoCaixa = -movimentacao.netChange;
                
                if (Math.abs(variacaoEfeitoCaixa) > 0.01) {
                     variacoes.FCO.total += variacaoEfeitoCaixa;
                     variacoes.FCO.detalhe.push({ nome: `Variação em ${conta.nome}`, variacao: variacaoEfeitoCaixa });
                }
            }
            // FCI & FCF
            else if(conta.tipoDFC === TipoDFC.FCI || conta.tipoDFC === TipoDFC.FCF) {
                 // Sale/Receipt (Credit) provides cash (+). Purchase/Payment (Debit) consumes cash (-).
                 variacaoEfeitoCaixa = movimentacao.totalCreditos - movimentacao.totalDebitos;
                 if (Math.abs(variacaoEfeitoCaixa) > 0.01) {
                    if (conta.tipoDFC === TipoDFC.FCI) {
                        variacoes.FCI.total += variacaoEfeitoCaixa;
                        variacoes.FCI.detalhe.push({ nome: `Movimentação em ${conta.nome}`, variacao: variacaoEfeitoCaixa });
                    } else {
                        variacoes.FCF.total += variacaoEfeitoCaixa;
                        variacoes.FCF.detalhe.push({ nome: `Movimentação em ${conta.nome}`, variacao: variacaoEfeitoCaixa });
                    }
                 }
            }
        }
    });

    return variacoes;
}

export function getIndicadoresFinanceiros(empresa: Empresa, saldosBalanco: Map<string, number>) {
    // DRE values must be calculated based on period movements (pre-closing).
    const lancamentosPeriodo = empresa.lancamentos.filter(l => !l.isDeleted && !l.isEncerramento);
    const saldosBrutosDRE = calcularSaldosBrutos(empresa.planoDeContas, lancamentosPeriodo);
    const dreValues = getValoresDRE(empresa.planoDeContas, saldosBrutosDRE);

    const { lucroLiquido, custos, receitaLiquida, resultadoOperacional, lucroBruto, despesasOperacionais } = dreValues;

    const { planoDeContas } = empresa;
    const findSaldo = (codigo: string) => {
        const conta = planoDeContas.find(c => c.codigo === codigo);
        return conta ? saldosBalanco.get(conta.id) || 0 : 0;
    };

    // Balance Sheet values are from the final, presentation-ready map.
    const totalAtivo = findSaldo('1');
    const patrimonioLiquido = findSaldo('3');
    const ativoCirculante = findSaldo('1.1');
    const passivoCirculante = findSaldo('2.1');
    const estoques = findSaldo('1.1.3');
    const contasAReceber = findSaldo('1.1.2');
    const fornecedores = findSaldo('2.1.1');
    const caixa = findSaldo('1.1.1');
    
    // Depreciation expense is from the DRE calculation.
    const despesaDepreciacaoConta = empresa.planoDeContas.find(c => c.codigo === '5.2.3.01');
    const despesaDepreciacao = despesaDepreciacaoConta ? (saldosBrutosDRE.get(despesaDepreciacaoConta.id) || 0) : 0;
    
    const ebitda = resultadoOperacional + despesaDepreciacao;

    // Liquidez
    const liquidezCorrente = passivoCirculante > 0 ? ativoCirculante / passivoCirculante : Infinity;
    const liquidezSeca = passivoCirculante > 0 ? (ativoCirculante - estoques) / passivoCirculante : Infinity;

    // Rentabilidade
    const ROA = totalAtivo > 0 ? lucroLiquido / totalAtivo : 0;
    const ROE = patrimonioLiquido > 0 ? lucroLiquido / patrimonioLiquido : 0;
    const margemBruta = receitaLiquida > 0 ? lucroBruto / receitaLiquida : 0;
    const margemLiquida = receitaLiquida > 0 ? lucroLiquido / receitaLiquida : 0;
    const margemEBITDA = receitaLiquida !== 0 ? ebitda / receitaLiquida : 0;

    // Eficiência/Ciclo
    const giroDoAtivo = totalAtivo > 0 ? receitaLiquida / totalAtivo : 0;
    const DSO_PMR = receitaLiquida > 0 ? (contasAReceber / receitaLiquida) * 360 : 0;
    const DPO_PMP = custos > 0 ? (fornecedores / custos) * 360 : 0;
    const DIO_PME = custos > 0 ? (estoques / custos) * 360 : 0;
    const CCC = DIO_PME + DSO_PMR - DPO_PMP;

    // Endividamento
    const passivoNaoCirculante = findSaldo('2.2');
    const dividaBruta = passivoCirculante + passivoNaoCirculante;
    const dividaLiquida = dividaBruta - caixa;
    const dividaLiquidaSobreEBITDA = ebitda !== 0 ? dividaLiquida / ebitda : Infinity;
    const alavancagemFinanceira = patrimonioLiquido > 0 ? totalAtivo / patrimonioLiquido : 0;
    
    // DuPont
    const dupont = {
        margemLiquida,
        giroDoAtivo,
        alavancagemFinanceira,
        roeCalculado: margemLiquida * giroDoAtivo * alavancagemFinanceira,
    };

    return {
        ...dreValues,
        ebitda,
        liquidezCorrente,
        liquidezSeca,
        ROA,
        ROE,
        margemBruta,
        margemLiquida,
        margemEBITDA,
        DSO_PMR,
        DPO_PMP,
        DIO_PME,
        CCC,
        dividaLiquida,
        dividaLiquidaSobreEBITDA,
        dupont,
    };
}