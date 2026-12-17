# Migração da base OpenBot

## Escopo

A base desktop, o renderer, o processo principal, a ponte IPC e os serviços locais foram importados do OpenBot. O checkout anterior permanece disponível no histórico Git. A integração com a Engine está em `src/backend/agent/engine-agent-client.ts` e no registro de providers. O provider Engine é configurado como endpoint personalizado, com modelo e credenciais mantidos pelo host.

O adaptador utiliza os contratos nativos de chat, despacho e ciclo de ferramentas da Engine. O host mantém as aprovações interativas e o armazenamento de conversas. Outros providers herdados continuam disponíveis.

## GitHub

O conector desktop herdado pode ser configurado com `VECTORA_GITHUB_CLIENT_ID` e `VECTORA_GITHUB_APP_SLUG`. O servidor de revisão usa sua própria configuração de GitHub App e o endpoint documentado em [Integração GitHub](vectora-bot-integration.md). Ele valida a origem dos webhooks, restringe instalações e repositórios e registra resultados em SQLite.

## Requisitos e limites

A referência de produto é [Vectora Bot #2](https://github.com/vectora-company/vectora-bot/issues/2). O runtime compartilhado é definido pelas issues [Engine #179](https://github.com/vectora-company/engine/issues/179), [#209](https://github.com/vectora-company/engine/issues/209) e [#227](https://github.com/vectora-company/engine/issues/227). A integração opcional com Services é descrita em [Engine #227](https://github.com/vectora-company/engine/issues/227) e [Vectora #6](https://github.com/vectora-company/vectora/issues/6).

A autenticação e os entitlements do modo hospedado precisam ser ligados ao Services no ambiente de implantação. A revisão local funciona com credenciais próprias. A interface de configuração desktop vem do OpenBot; a configuração do servidor GitHub usa variáveis de ambiente. O cancelamento de uma leitura nativa pendente depende de essa leitura retornar. Revisões longas exigem uma fila durável diante do prazo de resposta do GitHub.

Os arquivos criptografados de implantação do serviço OpenBot foram omitidos. Configure os serviços hospedados com credenciais e infraestrutura próprias antes de implantá-los. O desktop e o servidor GitHub local não precisam dessas credenciais. Os conectores de mídia e outras integrações de terceiros do OpenBot mantêm suas dependências específicas.
