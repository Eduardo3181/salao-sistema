# E-mail do sistema (KBLO360)

Os e-mails automáticos (confirmar conta, criar senha nova) saem pelo **Resend**, com o domínio **kblo360.com.br** comprovado em 02/12/2026 (região São Paulo).

**Repetir os passos 2 a 4 no projeto de produção** quando ele for criado. As configurações ficam em cada projeto do Supabase.

## 1. Domínio no Resend (feito em 02/12/2026)
Linhas no registro.br, em DNS > Configurar zona DNS, modo avançado:

| Tipo | Nome | Valor |
|---|---|---|
| TXT | `resend._domainkey` | chave DKIM copiada do Resend |
| CNAME | `rsend` | endereço copiado do Resend |
| CNAME | `send` | endereço copiado do Resend |

## 2. SMTP no Supabase
Caminho: Authentication > Emails > SMTP Settings > Enable custom SMTP.

| Campo | Valor |
|---|---|
| Sender email | `nao-responda@kblo360.com.br` |
| Sender name | `KBLO360` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | chave do Resend (API Keys, "Sending access"). Só a dona cola. **Nunca no chat nem no código.** |

## 3. Endereços permitidos
Caminho: Authentication > URL Configuration.
- **Site URL:** o endereço principal do sistema. Em produção: `https://kblo360.com.br`.
- **Redirect URLs:** incluir `http://localhost:3000/**`, só no projeto de teste, e `https://kblo360.com.br/**`.

Sem isso, o link do e-mail leva para o endereço errado.

## 4. Modelos de e-mail em português
Caminho: Authentication > Emails > Templates.

Os links usam `token_hash`. Assim funcionam mesmo se a pessoa abrir o e-mail em outro aparelho, por exemplo pedir no computador e abrir no celular.

### Confirm signup (confirmar conta)
Assunto: `KBLO360: confirme o seu e-mail`
```html
<h2>Bem-vindo(a) ao KBLO360!</h2>
<p>Falta só confirmar o seu e-mail para começar a usar o sistema.</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Confirmar meu e-mail</a></p>
<p>Se você não criou uma conta no KBLO360, ignore este e-mail.</p>
```

### Reset password (criar senha nova)
Assunto: `KBLO360: crie uma senha nova`
```html
<h2>Criar uma senha nova</h2>
<p>Recebemos um pedido para criar uma senha nova para a sua conta no KBLO360.</p>
<p><a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=recovery">Criar senha nova</a></p>
<p>O link vale por 1 hora e só pode ser usado uma vez. Se você não pediu, ignore este e-mail: a sua senha continua a mesma.</p>
```

O `&` antes de `token_hash` no modelo de senha nova é de propósito, porque o endereço de retorno já tem `?next=/redefinir-senha`. No modelo de confirmar conta é `?`.

## Custos
O plano gratuito do Resend manda até 3.000 e-mails por mês e 100 por dia. Ver `09-custos.md`.
