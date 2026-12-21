# Especificação de Segurança — Guilda Durin BDO

## 1. Invariantes de Dados
1. Toda gravação em `chatMessages`, `applications`, `members` e `events` exige autenticação verificada (`request.auth != null && request.auth.token.email_verified == true`).
2. `authorUid` e `ownerUid` devem sempre corresponder a `request.auth.uid` na criação e são imutáveis em atualizações.
3. Timestamps (`createdAt`, `updatedAt`) devem coincidir estritamente com `request.time`.
4. Todas as strings possuem limites explícitos de tamanho (`min`/`max`) e `isValidId` protege IDs de documentos em operações individuais.
5. `applications` nunca pode ser listada ou lida por terceiros: apenas o proprietário (`ownerUid == request.auth.uid`) ou administradores verificados (`isAdmin()`).
6. Usuários comuns não podem se autopromover para `Líder` ou `Oficial` em `members`, nem aprovar a própria candidatura em `applications`.
7. `chatMessages` restringe `authorRank` para usuários não-admin a `Membro` ou `Recruta` e permite apenas os canais `geral`, `nodewar` ou `comercio`.
8. Nenhuma coleção armazena e-mail, telefone ou endereço residencial (PII isolada fora de documentos públicos).
9. Consultas `list` avaliam explicitamente `resource.data` (`isPublic == true`, `channel in [...]`, ou `ownerUid == request.auth.uid`).

## 2. "Dirty Dozen" Payloads de Teste (devem retornar PERMISSION_DENIED)
1. **Chat Spoofing**: `POST /chatMessages/msg1` com `authorUid` diferente de `request.auth.uid`.
2. **Chat Shadow Field**: `POST /chatMessages/msg2` incluindo campo extra `{ isAdmin: true }`.
3. **Chat Oversized Text**: `POST /chatMessages/msg3` com `text` > 500 caracteres.
4. **Chat Timestamp Forge**: `POST /chatMessages/msg4` com `createdAt` fixo do cliente em vez de `request.time`.
5. **Application Status Skip**: `POST /applications/app1` com `status: "aprovado"` por não-admin.
6. **Application Cross-Read**: `GET /applications/otherApp` pertencente a outro `ownerUid` por não-admin.
7. **Application Self-Approve Update**: `PATCH /applications/ownApp` alterando `status` para `"aprovado"` por não-admin.
8. **Member Rank Escalation**: `POST /members/mem1` definindo `rank: "Líder"` por não-admin.
9. **Member Cross-Edit**: `PATCH /members/otherMem` alterando `gs` de outro usuário por não-admin.
10. **ID Poisoning**: `POST /chatMessages/$$$bad$$$` com caracteres inválidos no ID do documento.
11. **Unverified Admin Spoof**: `GET /applications` com `email: "reivarcanplay@gmail.com"` mas `email_verified: false`.
12. **Blanket Unscoped Chat List**: `LIST /chatMessages` sem filtro de canal válido ou sem autenticação.
