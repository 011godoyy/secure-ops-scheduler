# Secure Ops Scheduler

[![CI](https://github.com/011godoyy/secure-ops-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/011godoyy/secure-ops-scheduler/actions/workflows/ci.yml)

Aplicação desktop para organizar agendas operacionais com controle de acesso, importação de planilhas, auditoria e sincronização em tempo real. O projeto foi criado a partir de um problema real de operação e publicado como uma versão demonstrativa, sem dados, nomes ou credenciais da organização de origem.

## O problema

Processos distribuídos entre planilhas e sistemas isolados dificultam a rastreabilidade, a divisão de demandas e o acompanhamento de alterações. O Secure Ops Scheduler centraliza esse fluxo em uma experiência desktop e aplica regras de segurança no banco, não apenas na interface.

## Destaques técnicos

- Aplicação desktop multiplataforma com Tauri 2, React e TypeScript.
- Autenticação e autorização por perfis com Supabase Auth e PostgreSQL RLS.
- Importação validada de Excel/CSV, pré-visualização de erros e exportação estruturada.
- Atualização em tempo real de agendas e status operacionais.
- Auditoria de alterações e separação entre funções administrativas e operacionais.
- Política de conteúdo restritiva (CSP), validação de ambiente e varredura de segredos.
- Migrações versionadas e funções administrativas isoladas no backend.

## Arquitetura

```mermaid
flowchart LR
    UI["React + TypeScript"] --> DESKTOP["Tauri Desktop Shell"]
    UI --> SDK["Supabase Client"]
    SDK --> AUTH["Auth"]
    SDK --> DB["PostgreSQL + RLS"]
    SDK --> RT["Realtime"]
    ADMIN["Edge Functions"] --> AUTH
    ADMIN --> DB
```

| Camada | Tecnologias |
| --- | --- |
| Interface | React, TypeScript, Vite, Lucide |
| Desktop | Tauri 2, Rust |
| Dados | Supabase, PostgreSQL, Row Level Security |
| Integração | Excel, CSV, realtime e Edge Functions |
| Qualidade | TypeScript strict, secret scanning e CI |

## Executando localmente

Pré-requisitos: Node.js 20+, pnpm e uma instância local ou remota do Supabase.

```bash
pnpm install
copy .env.example .env
pnpm run dev
```

Para o aplicativo desktop:

```bash
pnpm run tauri dev
```

Configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` no `.env`. Nunca utilize uma `service_role` no cliente.

## Validação

```bash
pnpm run typecheck
pnpm run build
pnpm run security:check
```

## Segurança e privacidade

Este repositório contém apenas estrutura e dados demonstrativos. Informações internas, bancos reais, credenciais, artefatos de instalação e históricos operacionais não fazem parte do código público. Consulte [SECURITY.md](SECURITY.md).

## Contexto de portfólio

O projeto demonstra minha experiência em transformar rotinas operacionais baseadas em planilhas em software com autenticação, regras de acesso, rastreabilidade e validação de dados.

Desenvolvido por [Vitor Godoy Rodrigues](https://github.com/011godoyy).
