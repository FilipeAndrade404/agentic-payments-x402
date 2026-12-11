## O que muda e por quê

<!-- Intenção da mudança. O "como" está no diff; o review humano foca em design, risco e intenção. -->

## Risco

- [ ] Mexe em IAM, na chave KMS da carteira ou em quem pode assinar
- [ ] Mexe no teto de gasto, nas reservas ou na validação antes de assinar (rede, ativo, destinatário, valor)
- [ ] Muda o contrato x402 do seller (rotas, preços, rede, ofertas públicas)
- [ ] Mexe em autenticação (Cognito, validação do token de acesso)
- [ ] Adiciona ou altera supressão de cdk-nag ou Semgrep (justificativa no código)
- [ ] Adiciona dependência nova

## Como foi validado

<!-- Testes novos, `npm run check`, `cdk diff`, compra na Base Sepolia, etc. -->
