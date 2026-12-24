# 03 — Fluxos e máquinas de estado

## Fluxo principal de conversa

1. Canal recebe evento e autentica identidade e thread.
2. Allowlist é conferida; fora dela, nada é processado.
3. Evento é persistido na inbox com chave de dedupe.
4. Sessão é resolvida por canal, usuário e thread.
5. Orçamento é conferido antes de chamar o modelo.
6. Engine processa o turno; ferramenta com efeito externo pede aprovação
   no próprio canal, com argumentos visíveis.
7. Resultado é persistido e entregue de forma idempotente no canal.
8. Usage e eventos do turno são registrados.

## Fluxo de review de PR

1. Webhook valida assinatura, instalação e repositório autorizado.
2. Política de autor, fork, draft e teto diário é aplicada antes do modelo.
3. Review é enfileirado com idempotência por head do PR.
4. Análise usa diff e contexto; achados saem estruturados por arquivo/linha.
5. Publicação: comentário inline e review formal; achado alto/crítico impede
   aprovação formal.

## Fluxo de integração OAuth

1. Operador inicia no painel; backend registra identidade, provedor,
   estado e expiração.
2. Broker do Services conduz o OAuth; retorno valida identidade iniciadora.
3. Desfechos: sucesso, cancelamento, expiração ou falha do provedor — todos
   com aviso claro e status relido do backend.
4. Credencial vai para o cofre local; a tela só vê status.

## Máquinas de estado

### Turno

```text
recebido → persistido → processando → aguardando aprovação → executando
                                      ↘ negado/expirado → cancelado
processando → concluído → entregue
processando → falhou (provedor) → reportado, sessão viva
qualquer → interrompido (crash) → recuperação sem repetir efeito
```

### Aprovação

```text
pendente → aprovada (uso único) → consumida
pendente → negada → turno cancelado
pendente → expirada → turno cancelado
```

Token aprovado nunca volta a valer após uso, falha ou expiração.

### Entrega

```text
persistida → enviando → entregue
enviando → falhou → retry com backoff → entregue | dead-letter
```

Reenvio usa a mesma chave de entrega; duplicar no canal é defeito.

### Review

```text
enfileirado → analisando → publicado
enfileirado → obsoleto (head novo) → descartado com registro
analisando → falhou → retry limitado → publicado | dead-letter
```

### OAuth

```text
iniciado → aguardando provedor → conectado
iniciado → cancelado | expirado | falhou
conectado → expirado/revogado (status relido do backend)
```

### Saúde de canal

```text
desabilitado | inicializando | conectado | reconectando
desconectado | processo indisponível | desconhecido (dado vencido)
```

Ausência de medição é `desconhecido`, nunca `conectado`.
