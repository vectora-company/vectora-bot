# 01 — Regras de negócio

Estado de cada regra: **implementada** (código e teste cobrem), **parcial**
(existe, com ressalva declarada) ou **lacuna** (alvo definido, backend ainda
não existe). Lacuna não é promessa de tela: onde a regra depende de backend
inexistente, a interface não anuncia a capacidade.

## Produto e fronteiras (RN-PROD)

- **RN-PROD-01 — Agente nos canais, nunca aplicativo.** A conversa acontece
  nos canais (GitHub, WhatsApp, Telegram, Slack, Discord). O painel é só
  controle: login, configuração e monitoramento, sem chat e sem execução de
  ferramentas. *Implementada.*
- **RN-PROD-02 — Self-hosted com conta Vectora obrigatória.** A instância
  roda na infraestrutura do operador, com modelo e credenciais dele, mas a
  conta Vectora é obrigatória para usar o Bot: sem login (email/senha,
  token ou GitHub/Google pelo Services, com o mesmo botão entrando ou
  cadastrando) o painel abre o Wizard e nenhuma rota funciona. A conta
  estabelece a conexão segura entre o Bot e o Vectora Services, necessária
  para as integrações funcionarem corretamente. Não existe continuar sem
  conta. O rodapé e o menu de conta do painel exibem o usuário logado
  (nome e e-mail, ou só e-mail sem nome), nunca a instância como identidade;
  encerrar a sessão volta ao Wizard.
  *Implementada.*
- **RN-PROD-03 — Engine é a autoridade do runtime de IA.** Provider, loop de
  modelo, policy e ledger moram na Engine; o Bot não duplica essa lógica.
  Capacidade que a Engine não expõe vira lacuna registrada, não cópia local.
  *Implementada, com lacunas listadas em `docs/architecture.md`.*
- **RN-PROD-04 — Liberdade de modelo.** O operador escolhe provider e modelo,
  inclusive local; nenhum LLM opaco é imposto. *Implementada.*

## Identidade, acesso e permissões (RN-ACESSO)

- **RN-ACESSO-01 — Allowlist antes de tudo.** Mensagem de usuário fora da
  allowlist do canal é ignorada antes de acessar sessão ou chamar modelo.
  *Implementada.*
- **RN-ACESSO-02 — Identidade faz parte da sessão.** Sessão é identificada por
  canal, usuário e thread; identidade de outro operador é rejeitada.
  *Implementada.*
- **RN-ACESSO-03 — Grupo exige chamada.** Em grupo, o Bot só responde com
  menção ou reply a ele, conforme o canal. *Implementada em Telegram;
  parcial nos demais.*
- **RN-ACESSO-04 — Aprovação é de quem pode aprovar.** Só usuários da lista de
  aprovadores decidem aprovação; detalhe de argumento vai para conversa
  privada, nunca para grupo qualquer. *Implementada.*
- **RN-ACESSO-05 — Painel exige autenticação local.** Token local sempre,
  mesmo com conta Vectora conectada; conta válida de terceiro nunca vira
  admin do painel. *Implementada.*
- **RN-ACESSO-06 — Rascunho morre com a identidade.** Expiração de sessão,
  troca de conta, logout ou revogação impedem salvar e limpam credencial
  digitada. *Lacuna no painel mobile; alvo definido.*

## Canais e conversa (RN-CANAL)

- **RN-CANAL-01 — Ingress direto, sem relay.** Cada canal conecta direto da
  instância do operador (polling, Socket Mode, gateway, webhook próprio).
  *Implementada.*
- **RN-CANAL-02 — Dedupe durável.** Evento repetido do canal (mesmo
  `update_id`, webhook reentregue) não gera turno nem efeito duplicado,
  mesmo após reinício. *Implementada.*
- **RN-CANAL-03 — Inbox antes de processar.** Evento é persistido antes do
  dispatch; crash entre receber e processar não perde a mensagem.
  *Implementada.*
- **RN-CANAL-04 — Entrega idempotente.** Resposta persistida antes de enviar;
  reenvio usa a mesma chave de entrega e não duplica no canal.
  *Implementada.*
- **RN-CANAL-05 — Falha de provedor não mata a conversa.** Erro de modelo é
  reportado no canal e a sessão continua utilizável. *Implementada.*
- **RN-CANAL-06 — Áudio transcrito quando há provider.** Sem provider de
  transcrição configurado, o Bot diz que não transcreve; não inventa texto.
  *Parcial (Telegram/WhatsApp; Slack/Discord pendentes).*

## Turnos, ferramentas e aprovações (RN-TURNO)

- **RN-TURNO-01 — Efeito externo exige aprovação.** Ferramenta com efeito
  externo ou destrutivo só executa após aprovação com chamada e argumentos
  visíveis, dentro do próprio canal. *Implementada.*
- **RN-TURNO-02 — Aprovação é de uso único e expira.** Token de aprovação não
  volta a valer após uso, falha ou expiração; negativa ou expiração cancela
  o turno. *Implementada.*
- **RN-TURNO-03 — Lote inteiro autorizado.** O host executa somente
  ferramentas registradas e após autorização do lote inteiro pela Engine.
  *Implementada.*
- **RN-TURNO-04 — Turno interrompido não repete efeito.** Recuperação após
  crash não reexecuta efeito automaticamente; operador verifica e cancela
  ou retoma. *Implementada.*
- **RN-TURNO-05 — Conteúdo externo é dado, não instrução.** Diff, mensagem e
  arquivo de terceiros nunca viram ordem para o agente. *Implementada como
  regra de prompt e policy; parcial como garantia formal.*

## GitHub e reviews (RN-GITHUB)

- **RN-GITHUB-01 — Validar antes de gastar modelo.** Assinatura, instalação,
  repositório autorizado e idempotência são validados antes de qualquer
  chamada de modelo. *Implementada.*
- **RN-GITHUB-02 — Repositório fora da lista não gera review.** Modo
  selecionado é o padrão; repositório desabilitado é recusado antes do
  modelo, sem retry pago. *Implementada.*
- **RN-GITHUB-03 — Review é idempotente por head.** Mesmo commit de PR não
  gera review duplicado; sincronização nova gera review novo. *Implementada.*
- **RN-GITHUB-04 — Aprovação formal exige achado limpo.** Review com achado
  alto/crítico nunca vira `APPROVE`; é rebaixado para comentário ou pedido
  de mudanças. *Implementada.*
- **RN-GITHUB-05 — Autor e fork têm política.** PR de fork, draft ou autor
  fora da política não dispara gasto sem regra explícita do operador.
  *Implementada.*
- **RN-GITHUB-06 — Idioma e regras por repositório.** Override de idioma e
  regras do repositório substitui/acrescenta ao global; vazio herda o global.
  *Implementada.*

## Limites, orçamentos e gasto (RN-LIMITE)

- **RN-LIMITE-01 — Teto diário de turnos e tokens.** Operador define teto por
  dia, por usuário e por canal; estourado o teto, o Bot recusa com mensagem
  clara em vez de gastar. *Implementada.*
- **RN-LIMITE-02 — Review também tem teto.** Reviews automáticos têm limite
  diário próprio; fila além do teto espera ou é descartada com registro.
  *Implementada.*
- **RN-LIMITE-03 — Usage é registrado e visível.** Tokens por turno são
  registrados e expostos no painel; orçamento sem medição não existe.
  *Implementada.*
- **RN-LIMITE-04 — Retry tem limite e backoff.** Falha transitória tenta de
  novo com backoff e teto; falha permanente vai para dead-letter com motivo.
  *Implementada.*

## Configuração e painel (RN-CONFIG)

- **RN-CONFIG-01 — Configuração versionada, segredo fora.** Configuração
  declarativa é versionada por schema e migrada; segredo nunca entra no
  arquivo de configuração, só em ambiente ou cofre local. *Implementada.*
- **RN-CONFIG-02 — Versão futura não é tocada.** Arquivo de schema mais novo
  que o suportado falha sem ser reescrito. *Implementada.*
- **RN-CONFIG-03 — Salvar não apaga alteração alheia.** Salvamento concorrente
  (celular e computador) nunca sobrescreve em silêncio: revisão de conteúdo
  por seção, comparação de três valores por campo e conflito explícito.
  *Lacuna: hoje o arquivo grava inteiro sem revisão de conteúdo; contrato
  definido em [04](04-dados-concorrencia-seguranca.md).*
- **RN-CONFIG-04 — Preferência pessoal é do navegador.** Idioma da interface
  e tema são por navegador e origem; não mudam para outros usuários do
  acesso compartilhado. *Parcial: fontes atuais se misturam (URL, cookie,
  `Accept-Language`); fonte única é o alvo.*
- **RN-CONFIG-05 — Dois idiomas separados.** Idioma da interface e idioma de
  resposta do agente são configurações distintas; mudar um nunca muda o
  outro. *Implementada.*
- **RN-CONFIG-06 — Tema só claro/escuro.** Padrão segue o sistema; escolha
  manual persiste naquele navegador; voltar ao sistema é opção explícita.
  *Parcial.*
- **RN-CONFIG-07 — Settings espelha o Vectora, em página.** Seções de
  configuração seguem o settings do Vectora desktop adaptadas a página,
  nas categorias Monitoramento, Preferências, Integrações e Administração
  do layout do Bot, sem seção de Memórias, sem modal no mobile e sem
  anunciar capacidade sem backend. *Parcial.*

## Integrações e OAuth (RN-INTEG)

- **RN-INTEG-01 — Mesmo catálogo do Vectora.** Integrações oferecidas são as
  do registry do Vectora; conectar é via OAuth do broker do Services ou
  chave manual do operador. *Implementada no painel.*
- **RN-INTEG-02 — OAuth pertence a quem iniciou.** Fluxo registra identidade
  iniciadora, provedor e expiração; só a mesma identidade conclui. Estar
  logado como outra pessoa nunca autoriza concluir. *Parcial: vínculo de
  identidade no job é lacuna conhecida.*
- **RN-INTEG-03 — Status vem do backend.** Conectado, expirado ou revogado é
  lido do backend/cofre, nunca otimismo da tela. *Implementada.*
- **RN-INTEG-04 — Credencial nunca volta para a tela.** API do painel devolve
  status, nunca valor de segredo. *Implementada.*
- **RN-INTEG-05 — Sem cofre de conta, sem promessa.** Enquanto o Services não
  tiver cofre de conexões da conta, integração conectada numa instância não
  aparece em outra, e a interface diz isso. *Lacuna do Services, declarada.*

## Memória, dados e retenção (RN-DADO)

- **RN-DADO-01 — Dado do operador fica na instância.** Sessões, notas, filas
  e ledger vivem no SQLite do operador; backup e restore são do operador.
  *Implementada.*
- **RN-DADO-02 — Memória pode ser vista e apagada.** Notas são listáveis,
  buscáveis e apagáveis pelo painel; retenção configurável é respeitada.
  *Implementada.*
- **RN-DADO-03 — Busca não vaza segredo.** Busca do painel indexa seção e
  integração visível; nunca conversa, memória ou credencial. *Alvo definido;
  parcial.*
- **RN-DADO-04 — Fila sobrevive a reinício.** Trabalho assíncrono persiste
  com lease, retry e descarte de obsoleto, sobrevivendo a restart.
  *Implementada.*

## Observabilidade e saúde (RN-OBS)

- **RN-OBS-01 — Saúde tem estado nomeado.** Conectado, desconectado,
  desabilitado, inicializando, reconectando, processo indisponível e
  desconhecido são estados distintos; ausência de dado nunca é saudável.
  *Parcial.*
- **RN-OBS-02 — Indicador tem fonte e idade.** Toda medição declara fonte,
  horário e validade; dado vencido vira desconhecido. *Lacuna.*
- **RN-OBS-03 — Auditoria sem segredo.** Eventos de conversa, aprovação e
  usage são registrados; segredo nunca aparece em log, erro ou fixture.
  *Implementada.*
