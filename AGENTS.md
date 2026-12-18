# AGENTS.md — lancer-owlbear-extension-lite

Guia de arquitetura e regras inegociáveis para agentes de código neste repositório.

## Objetivo

Extensão leve de **Modo Ativo de LANCER** para o **Owlbear Rodeo** construída com
**Svelte 5 + TypeScript + CSS puro modular** e **banco gratuito de LCPs sob demanda**
(SQLite portável para Cloudflare D1+R2 ou VPS Docker).

- **Foco:** importar fichas do COMP/CON (ShareCode/JSON de Piloto, NPC e Encontro),
  resolver apenas os itens LCP usados pela ficha e conduzir combate ativo na mesa.
- **Fora de escopo:** criação/level-up de piloto, editor de hangar, compêndio completo,
  campanhas/narrativa e frameworks de UI pesados.

## Regras Visuais (INEGOCIÁVEIS)

1. **CSS puro modular** (`<style>` nativo do Svelte + `apps/extension/src/styles/tokens.css`).
   Sem Tailwind, sem Vuetify, sem biblioteca externa de UI.
2. **Paleta fechada (`gms_dark`)** — **não invente cores novas**:
   - `--bg: #11151c`, `--surface: #161c27`, `--surface-hover: #1f2837`,
     `--panel: #212d40`, `--panel-border: #364156`
   - `--primary: #b10012`, `--accent: #dd5562`, `--secondary: #48a6a7`
   - `--text: #c9cba3`, `--stark: #ffffff`, `--subtle: #9e9e9e`
   - Semânticas: `--error: #e84855`, `--warning: #f3de2c`, `--success: #78c091`, `--info: #0072bb`
3. **Sem efeitos piscantes ou brilhantes:** proibido usar `pulse`, `blink`, `glow` ou
   `box-shadow` neon. Alertas usam borda sólida e contraste limpo.
4. **Densidade enxuta:** exibir apenas dados úteis ao turno atual, cantos retos (`border-radius: 0`).

## Regras de Arquitetura e Owlbear

1. **Zero rede durante combate:** a API externa (`/api/lcp/*`, `/api/share/:code`, `/api/image`)
   nunca é chamada em alterações de PV, calor, ações, status ou movimentação de tokens.
2. **Sincronização 100% nativa no Owlbear:** `OBR.broadcast` (gzip + chunk 9 kB) +
   `OBR.scene.setMetadata` (escritor único = GM, debounce 1500 ms) + `OBR.scene.items`.
3. **Compatibilidade total de metadados:** manter as chaves `com.compcon.activemode/...`
   para reutilizar cenas e tokens configurados na versão anterior.
4. **Sem pré-carregamento pesado em background:** `background.html` não monta `sheet.html`
   em `0×0`; o popover da ficha abre sob demanda.
5. **Upload público de `.lcp` sempre protegido:** limite 5 MB comprimido / 15 MB descomprimido,
   allowlist de arquivos JSON, sanitização HTML, deduplicação `sha256` e proteção de
   pacotes oficiais (`is_official = 1`).

## Comandos

```bash
npm install
npm run seed:lcps     # popula data/lcp.sqlite a partir dos LCPs oficiais + pt-BR
npm run dev:api       # API Hono local (Node + node:sqlite) na porta 8787
npm run dev           # Extensão Svelte 5 (Vite) na porta 5173
npm run build         # Build de produção da extensão
npm run typecheck     # Checagem de tipos em todos os workspaces
npm test              # Vitest em packages/* e apps/*
```
