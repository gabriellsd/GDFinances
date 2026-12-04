# Teste OAuth MCP (fora do ChatGPT)

Use este fluxo para isolar se o **GDFinances** emite e troca tokens corretamente.  
Se este teste passar e o ChatGPT ainda falhar, o problema está no lado do conector (Protection, `iss`, Basic Auth no deploy, etc.).

## URL recomendada

```text
https://gdfinances-git-feat-chatgpt-finance-api-gabriellsds-projects.vercel.app
```

**Não use** o preview `fix/oauth-token-diagnostics` enquanto ele estiver com **Vercel Deployment Protection** (responde HTML em vez de JSON).

Checklist Vercel (Preview) — faça **antes** do script:

1. Project → Settings → Deployment Protection → desligar no preview do conector **ou** usar só o alias `feat` sem Protection.
2. Env Preview com: `SUPABASE_SERVICE_ROLE_KEY`, `OAUTH_ISSUER`, `OAUTH_JWT_*` (ver `docs/OAUTH_MCP_IMPLEMENTACAO.md`).
3. No Supabase **Preview** (não Production): rodar `supabase/migrations/20261030090000_chatgpt_oauth_authorization_server.sql`.
4. Confirme no browser que isto devolve JSON (não HTML):
   - `/.well-known/oauth-authorization-server`
   - `/api/assistant/mcp/oauth-protected-resource`
5. Smoke do DCR (deve ser **201**, não 500):

```powershell
Invoke-RestMethod -Method POST -Uri "https://SEU-PREVIEW.vercel.app/oauth/register" -ContentType "application/json" -Body '{"client_name":"ping","redirect_uris":["http://localhost:8765/callback"],"token_endpoint_auth_method":"none"}'
```

> Agora o preview `feat` está respondendo **500** no `/oauth/register`. Sem DCR o teste e o ChatGPT ficam bloqueados — corrija service role + migration primeiro.

## Como rodar o teste

Quando o smoke do DCR acima retornar `client_id`, rode na raiz do projeto:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-oauth-mcp.ps1
```

Outra BaseUrl:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-oauth-mcp.ps1 -BaseUrl "https://SUA-URL.vercel.app"
```

O script vai:

1. Validar discovery (falha se vier HTML/Protection)
2. Registrar um cliente DCR com redirect `http://localhost:8765/callback` (não use `127.0.0.1`)
3. Abrir o login/consentimento no navegador
4. Capturar o `code` + validar `iss`/`state`
5. Trocar `code → access_token`
6. Probe de Basic Auth (precisa do fix deployado para ficar verde)
7. Chamar MCP `tools/list` com o Bearer

**Sucesso esperado:** mensagem `SUCESSO. O Authorization Server troca code->token e o MCP aceita o JWT.`

## Depois do teste local — ChatGPT

1. No ChatGPT (Developer Mode), conector MCP:
   ```text
   https://gdfinances-git-feat-chatgpt-finance-api-gabriellsds-projects.vercel.app/api/assistant/mcp
   ```
2. Remova a conexão antiga e conecte de novo (limpa client/state quebrado).
3. Autorize no GDFinances.
4. Nos logs Vercel, procure `POST /oauth/token` e, se rejeitar, o reason (`missing_client_id`, `resource_mismatch`, etc.).

## Correções já feitas neste workspace (ainda precisam ir para o GitHub/Vercel)

- `/oauth/token` aceita `client_id` via **HTTP Basic** (compat ChatGPT)
- Metadata anuncia `none` + `client_secret_basic`
- Protected Resource em `/.well-known/oauth-protected-resource` (+ path RFC 9728)
- `WWW-Authenticate` do MCP aponta para o issuer estável (`OAUTH_ISSUER`)

Sem push/deploy, o probe Basic Auth do script pode avisar `FIX AINDA NAO DEPLOYADO` — o passo 4 (body) ainda deve passar no preview `feat` atual.
