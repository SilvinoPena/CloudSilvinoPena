


import React, { useState, useMemo } from 'react';
import { useContabilidade } from '../hooks/useContabilidade';
import { Card, Button, Input, Alert, AlertDescription, Spinner, Modal } from '../components/ui';
import { CalculatorIcon, CheckCircleIcon, AlertCircleIcon, ArrowUturnLeftIcon } from '../components/ui/Icons';
import { getValoresDRE, formatCurrency } from '../services/contabilidadeService';
import { LancamentoContabil, NaturezaConta, TipoConta, ContaContabil } from '../types';
import { PLANO_DE_CONTAS_PADRAO } from '../constants';

const Fechamento: React.FC = () => {
    const { empresaSelecionada, addLancamentosBatch, addLancamento, desfazerApuracao, addMissingAccounts } = useContabilidade();
    const [isLoading, setIsLoading] = useState(false);
    const [feedback, setFeedback] = useState<{ type: 'success' | 'error', message: string } | null>(null);
    const [isReviewModalOpen, setReviewModalOpen] = useState(false);
    const [periodoSelecionado, setPeriodoSelecionado] = useState(new Date().toISOString().slice(0, 7)); // YYYY-MM

    const [depreciacao, setDepreciacao] = useState({
        data: new Date().toISOString().split('T')[0],
        valor: ''
    });

    const [cmv, setCmv] = useState({
        data: new Date().toISOString().split('T')[0],
        valor: ''
    });

    const periodosApurados = useMemo(() => {
        if (!empresaSelecionada) return [];
        const periodos = new Set<string>();
        empresaSelecionada.lancamentos.forEach(l => {
            if (l.periodoApuracao) {
                periodos.add(l.periodoApuracao);
            }
        });
        return Array.from(periodos).sort().reverse();
    }, [empresaSelecionada]);

    const apuracaoJaRealizada = useMemo(() => {
        return periodosApurados.includes(periodoSelecionado);
    }, [periodosApurados, periodoSelecionado]);

    const { dre, saldosBrutos } = useMemo(() => {
        if (!empresaSelecionada) return { dre: null, saldosBrutos: new Map() };
        
        const lancamentosDoMes = empresaSelecionada.lancamentos.filter(l => 
            !l.isDeleted && 
            l.data.startsWith(periodoSelecionado) &&
            !l.isEncerramento
        );

        const brutos = new Map<string, number>();
        lancamentosDoMes.forEach(lancamento => {
            lancamento.partidas.forEach(partida => {
                const saldoAtual = brutos.get(partida.contaId) || 0;
                const valor = partida.tipo === 'D' ? partida.valor : -partida.valor;
                brutos.set(partida.contaId, saldoAtual + valor);
            });
        });

        const dreResult = getValoresDRE(empresaSelecionada.planoDeContas, brutos);
        return { dre: dreResult, saldosBrutos: brutos };
    }, [empresaSelecionada, periodoSelecionado]);

    const areAccount = useMemo(() => empresaSelecionada?.planoDeContas.find(c => c.codigo === '7.1.1.01'), [empresaSelecionada]);
    const lucrosAccount = useMemo(() => empresaSelecionada?.planoDeContas.find(c => c.codigo === '3.2.1.01'), [empresaSelecionada]);
    const contasEssenciaisExistem = useMemo(() => !!areAccount && !!lucrosAccount, [areAccount, lucrosAccount]);

    if (!empresaSelecionada || !dre) {
        return <p>Selecione uma empresa para acessar as ferramentas de fechamento.</p>;
    }

    const handleAddContasEssenciais = () => {
        if (!empresaSelecionada) return;
        const { planoDeContas } = empresaSelecionada;
        const planoPadrao = PLANO_DE_CONTAS_PADRAO;
        const requiredCodes = ['3', '3.2', '3.2.1.01', '7', '7.1.1.01'];
        const contasParaAdicionar = requiredCodes
            .filter(code => !planoDeContas.some(c => c.codigo === code))
            .map(code => planoPadrao.find(c => c.codigo === code))
            .filter((c): c is ContaContabil => c !== undefined);

        if (contasParaAdicionar.length > 0) {
            addMissingAccounts(contasParaAdicionar);
            setFeedback({ type: 'success', message: 'Contas essenciais adicionadas! Você já pode prosseguir com a apuração.' });
        }
    };

    const handleIniciarApuracao = () => {
        setFeedback(null);
        if (apuracaoJaRealizada) {
            setFeedback({ type: 'error', message: "Apuração já realizada para este período." });
            return;
        }
        if (Math.abs(dre.lucroLiquido) < 0.01) {
            setFeedback({ type: 'error', message: 'Nenhum resultado a ser apurado neste mês.' });
            return;
        }
        setReviewModalOpen(true);
    };

    const handleConfirmarApuracao = () => {
        setIsLoading(true);
        setFeedback(null);

        if (!areAccount || !lucrosAccount) {
            setFeedback({ type: 'error', message: "Contas essenciais para apuração não encontradas." });
            setIsLoading(false);
            return;
        }

        const getLastDayOfMonth = (yearMonth: string): string => {
            const [year, month] = yearMonth.split('-').map(Number);
            const date = new Date(year, month, 0);
            return date.toISOString().split('T')[0];
        };
        const dataLancamento = getLastDayOfMonth(periodoSelecionado);
        const mesAno = `${periodoSelecionado.substring(5, 7)}/${periodoSelecionado.substring(0, 4)}`;

        const pnlContas = empresaSelecionada.planoDeContas.filter(c =>
            [NaturezaConta.RECEITA, NaturezaConta.CUSTO, NaturezaConta.DESPESA].includes(c.natureza) &&
            c.tipo === TipoConta.ANALITICA
        );

        const lancamentoZeramento: Omit<LancamentoContabil, 'id' | 'isDeleted'> = {
            data: dataLancamento,
            historico: `Zeramento das Contas de Resultado - ${mesAno}`,
            partidas: [],
            isEncerramento: true,
            periodoApuracao: periodoSelecionado,
        };

        pnlContas.forEach(conta => {
            const saldoBruto = saldosBrutos.get(conta.id) || 0;
            if (Math.abs(saldoBruto) < 0.01) return;
            lancamentoZeramento.partidas.push({
                contaId: conta.id,
                tipo: saldoBruto < 0 ? 'D' : 'C',
                valor: Math.abs(saldoBruto)
            });
        });

        if (dre.lucroLiquido !== 0) {
            lancamentoZeramento.partidas.push({
                contaId: areAccount.id,
                tipo: dre.lucroLiquido > 0 ? 'C' : 'D',
                valor: Math.abs(dre.lucroLiquido)
            });
        }

        const lancamentoTransferenciaPL: Omit<LancamentoContabil, 'id' | 'isDeleted'> = {
            data: dataLancamento,
            historico: `Transferência do Resultado Apurado para o PL - ${mesAno}`,
            partidas: [
                { contaId: areAccount.id, tipo: dre.lucroLiquido > 0 ? 'D' : 'C', valor: Math.abs(dre.lucroLiquido) },
                { contaId: lucrosAccount.id, tipo: dre.lucroLiquido > 0 ? 'C' : 'D', valor: Math.abs(dre.lucroLiquido) }
            ],
            isEncerramento: true,
            periodoApuracao: periodoSelecionado,
        };

        if (lancamentoZeramento.partidas.length > 1) {
            addLancamentosBatch([lancamentoZeramento, lancamentoTransferenciaPL]);
            setFeedback({ type: 'success', message: `Apuração de ${mesAno} realizada com sucesso!` });
        } else {
            setFeedback({ type: 'error', message: 'Nenhuma conta de resultado com saldo encontrada para apuração.' });
        }

        setIsLoading(false);
        setReviewModalOpen(false);
    };

    const handleLancar = (tipo: 'depreciacao' | 'cmv') => {
        setIsLoading(true);
        setFeedback(null);
        
        const isDep = tipo === 'depreciacao';
        const form = isDep ? depreciacao : cmv;
        const valor = parseFloat(form.valor);

        if (!valor || valor <= 0 || !form.data) {
             setFeedback({ type: 'error', message: 'Por favor, preencha a data e um valor válido.' });
             setIsLoading(false);
             return;
        }

        const contaDebitoCod = isDep ? '5.2.3.01' : '6.1.1.01';
        const contaCreditoCod = isDep ? '1.2.1.09' : '1.1.3.01';
        const historico = isDep 
            ? `Depreciação ref. ${new Date(form.data).toLocaleString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC'})}`
            : `Apuração CMV ref. ${new Date(form.data).toLocaleString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC'})}`;
        
        const contaDebito = empresaSelecionada.planoDeContas.find(c => c.codigo === contaDebitoCod);
        const contaCredito = empresaSelecionada.planoDeContas.find(c => c.codigo === contaCreditoCod);

        if (!contaDebito || !contaCredito) {
            setFeedback({ type: 'error', message: `Conta (${isDep ? '5.2.3.01/1.2.1.09' : '6.1.1.01/1.1.3.01'}) não encontrada no plano de contas.` });
            setIsLoading(false);
            return;
        }
        
        addLancamento({
            data: form.data,
            historico,
            partidas: [
                { contaId: contaDebito.id, tipo: 'D', valor },
                { contaId: contaCredito.id, tipo: 'C', valor }
            ]
        });

        setFeedback({ type: 'success', message: `Lançamento de ${tipo} efetuado com sucesso!` });
        if (isDep) setDepreciacao({ data: new Date().toISOString().split('T')[0], valor: ''});
        else setCmv({ data: new Date().toISOString().split('T')[0], valor: ''});
        setIsLoading(false);
    };

    const handleDesfazerApuracao = (periodo: string) => {
        const mesAno = `${periodo.substring(5,7)}/${periodo.substring(0,4)}`;
        if (window.confirm(`Tem certeza que deseja desfazer a apuração de ${mesAno}? Todos os lançamentos de encerramento deste mês serão excluídos permanentemente.`)) {
            desfazerApuracao(periodo);
            setFeedback({ type: 'success', message: 'Apuração do período desfeita com sucesso.' });
        }
    };

    return (
        <div className="space-y-6">
            <h2 className="text-2xl font-bold text-black">Fechamento e Apuração</h2>
            <p className="text-black">Ferramentas para apuração mensal de resultado e lançamentos de ajuste.</p>

            {feedback && (
                <Alert variant={feedback.type === 'success' ? 'default' : 'destructive'}>
                    {feedback.type === 'success' ? <CheckCircleIcon className="h-5 w-5 text-black" /> : <AlertCircleIcon className="h-5 w-5 text-black" />}
                    <AlertDescription>{feedback.message}</AlertDescription>
                </Alert>
            )}
            
            <Card className="p-6">
                <h3 className="text-lg font-semibold text-black mb-2">Apuração Mensal de Resultado (ARE)</h3>
                <p className="text-sm text-black mb-4">Zera as contas de resultado do mês selecionado e transfere o resultado para o PL.</p>
                
                {!contasEssenciaisExistem && !apuracaoJaRealizada ? (
                     <Alert variant="destructive" className="items-center mb-4">
                        <AlertCircleIcon className="h-5 w-5 text-black" />
                        <AlertDescription className="flex-grow">Contas essenciais para apuração não encontradas.</AlertDescription>
                        <Button onClick={handleAddContasEssenciais} variant="secondary" className="bg-rose-200 hover:bg-rose-300 text-black border-rose-400">Adicionar</Button>
                    </Alert>
                ) : (
                    <>
                        <div className="mb-4">
                            <Input 
                                label="Selecione o Mês para Apuração"
                                type="month"
                                value={periodoSelecionado}
                                onChange={(e) => setPeriodoSelecionado(e.target.value)}
                            />
                        </div>
                        <div className="bg-blue-50 p-4 rounded-lg text-center mb-4">
                            <p className="text-sm text-black">Resultado a Apurar para {periodoSelecionado.substring(5,7)}/{periodoSelecionado.substring(0,4)}</p>
                            <p className={`text-2xl font-bold ${apuracaoJaRealizada ? 'text-black' : (dre.lucroLiquido >= 0 ? 'text-black' : 'text-rose-600')}`}>
                                {apuracaoJaRealizada ? 'MÊS APURADO' : formatCurrency(dre.lucroLiquido)}
                            </p>
                        </div>
                        <Button onClick={handleIniciarApuracao} disabled={isLoading || apuracaoJaRealizada || !contasEssenciaisExistem} className="w-full">
                            {isLoading ? <Spinner /> : 'Revisar e Apurar Mês'}
                        </Button>
                    </>
                )}
            </Card>

            {periodosApurados.length > 0 && (
                <Card>
                    <div className="p-6">
                        <h3 className="text-lg font-semibold text-black">Histórico de Apurações</h3>
                        <p className="text-sm text-black">Reverta um fechamento mensal caso precise fazer correções.</p>
                    </div>
                    <ul className="divide-y divide-blue-200">
                        {periodosApurados.map(periodo => (
                            <li key={periodo} className="px-6 py-3 flex justify-between items-center">
                                <div>
                                    <p className="font-semibold text-black">{new Date(`${periodo}-02`).toLocaleString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</p>
                                    <span className="text-xs text-black/70">Período: {periodo}</span>
                                </div>
                                <Button onClick={() => handleDesfazerApuracao(periodo)} variant="danger" size="sm" className="flex items-center gap-1">
                                    <ArrowUturnLeftIcon className="h-4 w-4" /> Desfazer
                                </Button>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}

            <div className="pt-4 border-t border-blue-200">
                <h3 className="text-xl font-bold text-black mb-4">Lançamentos de Ajuste</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <Card className="p-6">
                        <h3 className="text-lg font-semibold text-black mb-2">Lançamento de Depreciação</h3>
                        <p className="text-sm text-black mb-4">Efetua o lançamento mensal da despesa de depreciação.</p>
                        <div className="space-y-4 mb-4">
                            <Input label="Competência" type="date" value={depreciacao.data} onChange={(e) => setDepreciacao(p => ({ ...p, data: e.target.value }))} />
                            <Input label="Valor da Depreciação (R$)" type="number" placeholder="Ex: 150.00" value={depreciacao.valor} onChange={(e) => setDepreciacao(p => ({ ...p, valor: e.target.value }))} />
                        </div>
                        <Button onClick={() => handleLancar('depreciacao')} disabled={isLoading} className="w-full">{isLoading ? <Spinner /> : 'Lançar Depreciação'}</Button>
                    </Card>
                    <Card className="p-6">
                        <h3 className="text-lg font-semibold text-black mb-2">Apuração do CMV</h3>
                        <p className="text-sm text-black mb-4">Reconhece o Custo da Mercadoria Vendida.</p>
                        <div className="space-y-4 mb-4">
                            <Input label="Competência" type="date" value={cmv.data} onChange={(e) => setCmv(p => ({ ...p, data: e.target.value }))} />
                            <Input label="Custo Total das Vendas (R$)" type="number" placeholder="Ex: 1250.00" value={cmv.valor} onChange={(e) => setCmv(p => ({ ...p, valor: e.target.value }))} />
                        </div>
                        <Button onClick={() => handleLancar('cmv')} disabled={isLoading} className="w-full">{isLoading ? <Spinner /> : 'Lançar CMV'}</Button>
                    </Card>
                </div>
            </div>

            <Modal isOpen={isReviewModalOpen} onClose={() => setReviewModalOpen(false)} title="Confirmação da Apuração Mensal">
                <div className="space-y-4 text-black">
                    <p>Você está prestes a realizar o fechamento de <strong className="text-black">{new Date(`${periodoSelecionado}-02`).toLocaleString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</strong>.</p>
                    <div className="bg-blue-100 p-4 rounded-lg">
                        <div className="flex justify-between items-center">
                            <span className="font-semibold">Resultado Líquido do Mês a Apurar:</span>
                            <span className={`font-bold text-lg ${dre.lucroLiquido >= 0 ? 'text-black' : 'text-rose-600'}`}>{formatCurrency(dre.lucroLiquido)}</span>
                        </div>
                    </div>
                    <div>
                        <h4 className="font-semibold mb-2">O sistema irá gerar 2 lançamentos automáticos:</h4>
                        <ul className="list-decimal list-inside text-sm space-y-1">
                            <li><strong>Zeramento:</strong> As contas de Receita, Custo e Despesa do mês serão zeradas, com a contrapartida na conta "Apuração do Resultado do Exercício (ARE)".</li>
                            <li><strong>Transferência:</strong> O saldo da conta ARE será transferido para "Lucros/Prejuízos Acumulados" no Patrimônio Líquido.</li>
                        </ul>
                    </div>
                    <Alert variant="default">
                        <AlertCircleIcon className="h-5 w-5"/>
                        <AlertDescription>Esta ação pode ser revertida na tela de Fechamento, na seção "Histórico de Apurações".</AlertDescription>
                    </Alert>
                    <div className="flex justify-end space-x-3 pt-4">
                        <Button variant="secondary" onClick={() => setReviewModalOpen(false)}>Cancelar</Button>
                        <Button onClick={handleConfirmarApuracao} disabled={isLoading}>{isLoading ? <Spinner/> : "Confirmar e Lançar"}</Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export default Fechamento;