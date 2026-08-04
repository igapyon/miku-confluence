# Atlassian API Token Setup

This guide explains how to create the Atlassian API token used by the current
`miku-confluence` CLI and place it in the local execution environment.

## Which token to create

The current adapter sends Basic authentication to the selected Confluence Cloud
site at `<site-origin>/wiki/api/v2`. Create an API token **without scopes** by
selecting **Create API token** in the Atlassian account page.

Atlassian also offers API tokens with scopes. Those tokens are used through the
Atlassian API gateway (`api.atlassian.com/ex/confluence/<cloudId>`), which is
not the endpoint used by this direct-site adapter. Do not select **Create API
token with scopes** for the current CLI.

## Create the token

1. Open [Atlassian API token management](https://id.atlassian.com/manage-profile/security/api-tokens) and sign in with the account that can view the target Confluence page.
2. Select **Create API token** (not the scoped-token option).
3. Give it a purpose-specific name, such as `miku-confluence-local`.
4. Select an expiration date appropriate to the test or maintenance period.
5. Create the token and copy it immediately.

Atlassian shows the token value only at creation time; store it in a password
manager if it must be retained. The current account-token UI uses an expiry of
up to one year, with one year as the default. Do not use the Atlassian account
password as a substitute for the API token.

## Put the token in `.env`

From the repository root, create a values-empty local template if needed:

```sh
node bundle/miku-confluence.mjs config init
```

Edit `.env` locally and set the three values:

```sh
export MIKU_CONFLUENCE_BASE_URL="https://toshikiiga.atlassian.net"
export MIKU_CONFLUENCE_EMAIL="your-atlassian-account-email"
export MIKU_CONFLUENCE_API_TOKEN="paste-the-token-here"
```

`https://toshikiiga.atlassian.net` is the disposable Confluence Cloud test
Confluence site selected for this project. Replace it when connecting to another site.
The CLI does not load `.env` automatically, so load only your own local file
before the live command:

```sh
source .env
```

Never put the token in operation JSON, a CLI argument, test fixture, commit,
or shared log. The generated `.env` is ignored by this repository, but it still
contains a secret after you fill it in.

## Use and revoke it

The current CLI is locally restricted to `READ` by default. Its optional
`CREATE` and `UPDATE` workflows require both an explicit local permission and
`--confirm-destructive`; use [Live Write Runbook](live-write-runbook.md) only
with an operator-designated scratch page or dedicated space. Confluence also
enforces the site permissions of the Atlassian account associated with the
token.

When the disposable test or local work is finished, remove the shell values:

```sh
unset MIKU_CONFLUENCE_BASE_URL
unset MIKU_CONFLUENCE_EMAIL
unset MIKU_CONFLUENCE_API_TOKEN
```

To permanently invalidate the token, return to the Atlassian API token
management page and select **Revoke** for that token. Revocation cannot be
undone; create a replacement token if the CLI needs to connect again.

## References

- [Manage API tokens for your Atlassian account](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)
- [Confluence Cloud Basic authentication for REST APIs](https://developer.atlassian.com/cloud/confluence/basic-auth-for-rest-apis/)
- [Live Read-only Export Guide](live-readonly-export.md)
- [Live Write Runbook](live-write-runbook.md)
