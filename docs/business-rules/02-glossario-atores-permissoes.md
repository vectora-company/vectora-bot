# 02 — Glossário, atores e permissões

## Glossário

| Termo | Significado |
| --- | --- |
| Operador | Pessoa dona da instância; configura modelo, canais, regras e limites |
| Usuário de canal | Pessoa que conversa com o Bot num canal, dentro da allowlist |
| Aprovador | Usuário autorizado a aprovar ferramenta com efeito externo |
| Instância | Uma instalação do Bot, com seu SQLite, configuração e credenciais |
| Canal | Adapter de entrada/saída: GitHub, WhatsApp, Telegram, Slack, Discord |
| Sessão | Conversa identificada por canal, usuário e thread, com histórico próprio |
| Turno | Uma rodada de processamento: entrada, modelo, ferramentas, entrega |
| Ferramenta | Ação executável pelo agente atrás da policy da Engine |
| Aprovação | Decisão humana, de uso único e com expiração, sobre uma chamada |
| Review | Análise de PR publicada como comentário inline e/ou review formal |
| Integração | Conexão com serviço externo via OAuth ou chave do operador |
| Provider | Serviço de modelo configurado pelo operador, com perfil e fallback |
| Persona | Nome e instruções de comportamento do agente na instância |
| Rascunho | Alteração de configuração ainda não salva, por seção e identidade |
| Revisão de conteúdo | Versão do conteúdo da configuração, distinta da versão de schema |
| Lacuna | Regra definida cujo backend ainda não existe; não é capacidade pronta |

## Atores

- **Operador**: instala, configura, conecta canais e integrações, define
  limites, aprova ou delega aprovação, lê uso e saúde.
- **Usuário de canal**: conversa e pede tarefas dentro da allowlist; não
  configura a instância nem vê segredo.
- **Aprovador**: decide aprovações; pode ser o operador ou lista delegada.
- **Autor de PR**: dispara review pelos eventos do GitHub, sujeito à política
  de autor, fork e repositório autorizado.
- **Conta Vectora (Services)**: identidade opcional para login e OAuth;
  nunca substitui a autenticação local do painel.
- **Engine**: autoridade de runtime de IA; valida contrato, policy e ledger.
- **Terceiro não autorizado**: qualquer identidade fora das allowlists; não
  acessa sessão, não dispara modelo, não conclui OAuth alheio.

## Matriz de permissão

| Ação | Operador | Aprovador | Usuário de canal | Autor de PR | Terceiro |
| --- | --- | --- | --- | --- | --- |
| Conversar no canal | sim | sim | se na allowlist | não | não |
| Aprovar ferramenta | sim | sim | não | não | não |
| Configurar instância | sim | não | não | não | não |
| Conectar integração | sim | não | não | não | não |
| Ver uso e saúde | sim | não | não | não | não |
| Disparar review | sim | não | não | se política permitir | não |
| Concluir OAuth | só quem iniciou | não | não | não | não |
| Ver valor de segredo | nunca pela tela | nunca | nunca | nunca | nunca |

Regra geral: permissão é negada por padrão. Allowlist vazia não significa
"todos"; significa ninguém além do operador, salvo canal cuja política
documentada diga o contrário.
