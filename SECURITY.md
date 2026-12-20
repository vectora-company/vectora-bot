# Segurança

O Vectora Bot roda na infraestrutura do operador e guarda credenciais do
GitHub App e do endpoint de inferência. Trate a chave privada do GitHub App,
o segredo do webhook e os tokens de review como segredos: fora do controle de
versão, com permissões mínimas e rotação quando houver suspeita de exposição.

Conteúdo de pull requests é entrada não confiável. O Bot valida assinatura do
webhook, instalação e repositório numa allowlist antes de processar ou
publicar qualquer resultado.

Para relatar uma vulnerabilidade, abra um aviso privado de segurança
(Security Advisory) neste repositório em vez de uma issue pública.
