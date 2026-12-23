# 04 — Dados, concorrência, segurança e privacidade

## Invariantes de dados

- **INV-01** Configuração nunca contém segredo; segredo vive em ambiente ou
  cofre local com permissão restrita.
- **INV-02** Sessão pertence a uma identidade; histórico de uma identidade
  nunca aparece para outra.
- **INV-03** Efeito externo aprovado executa no máximo uma vez por aprovação.
- **INV-04** Entrega repetida usa a mesma chave e não duplica no canal.
- **INV-05** Review publicado corresponde ao head analisado; head novo não
  herda review velho como se fosse atual.
- **INV-06** Usage registrado é a fonte do orçamento; gasto sem registro é
  defeito.
- **INV-07** Arquivo de configuração de schema futuro nunca é reescrito.

## Concorrência de configuração (contrato alvo)

Hoje `saveBotConfig()` grava o JSON inteiro com `renameSync`: protege contra
arquivo parcial, não contra duas gravações concorrentes. O contrato alvo:

1. **Revisão de conteúdo persistida**, distinta da versão de schema,
   respeitada por todos os escritores: painel, CLI e qualquer processo.
2. **Exclusão mútua entre processos** cobrindo leitura, comparação,
   validação do documento resultante e escrita.
3. **Unidade de revisão por seção**, exceto campos compartilhados, que
   revisam juntos numa unidade nomeada (ex.: `provider.profiles` e
   `provider.fallback`).
4. **Comparação de três valores por campo**: original, proposto e remoto.
   Ausente, removido e `null` são estados distintos; array e objeto comparam
   por valor profundo; excluir item alterado concorrentemente é conflito.
5. **Atomicidade**: conflito em qualquer campo rejeita o salvamento inteiro
   da seção, preservando o rascunho; escolha é explícita por campo e a nova
   tentativa repete a comparação com a revisão nova.
6. **Serialização na aba**: salvamentos da mesma seção nunca correm em
   paralelo; resposta fora de ordem é descartada; edição durante o request
   permanece suja.

Enquanto esse contrato não existir no código, RN-CONFIG-03 permanece lacuna
declarada e a interface não promete salvamento simultâneo seguro.

## Segurança

- Webhook valida assinatura antes de qualquer processamento ou gasto.
- Conteúdo externo (diff, mensagem, arquivo) é dado não confiável; instrução
  embutida nele nunca é seguida.
- Painel exige token local sempre; CSRF, cookie e CSP seguem o padrão já
  implementado; conta Vectora não concede admin local.
- OAuth é vinculado à identidade iniciadora; autenticado como outra pessoa
  não conclui fluxo alheio.
- Segredo nunca aparece em log, erro, exemplo, fixture ou resposta de API.
- URL de provider não carrega credencial embutida.

## Privacidade e retenção

- Dado de conversa, memória e uso fica na instância do operador.
- Memória pode ser desligada, listada, buscada e apagada; retenção
  configurada apaga o que venceu.
- Busca do painel não indexa conversa, memória nem credencial.
- Rascunho com credencial digitada nunca vai para armazenamento persistente
  do navegador e morre com a identidade/sessão.
- Backup do ledger é operação do operador, com verificação de integridade.
