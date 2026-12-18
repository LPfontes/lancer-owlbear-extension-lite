<script lang="ts">
  import { onMount } from 'svelte'
  import {
    applyResponsiveActionSize,
    createChatMessage,
    isChatMessageVisible,
    openAppModal,
    openOrShowSheetWindow,
    parseChatCommand,
    type TableChatCategory,
    type TableChatMessage,
  } from '@lancer-lite/obr'
  import {
    getTableChatClient,
    resolvePlayerIdentity,
    type ObrPlayerIdentity,
  } from '../../lib/obr/runtime.ts'
  import { emitDice3DRoll, extractVisualDiceFromDetail } from '../../lib/dice3d/dice3dStore.ts'
  import Dice3DOverlay from '../hud/Dice3DOverlay.svelte'

  interface Props {
    embedded?: boolean
    onNavigate?: (view: 'hub' | 'tracker' | 'import') => void
  }

  let { embedded = false, onNavigate }: Props = $props()

  let identity = $state<ObrPlayerIdentity>({
    ready: false,
    id: 'local',
    name: 'Piloto',
    role: 'PLAYER',
  })
  let messages = $state<TableChatMessage[]>([])
  let filterCategory = $state<'all' | 'rolls' | 'damage' | 'chat' | 'whisper'>('all')
  let searchQuery = $state('')
  let draft = $state('')
  let inputError = $state('')
  let feedEl = $state<HTMLElement | null>(null)

  const chat = getTableChatClient()

  let visibleMessages = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase()
    return messages.filter((m) => {
      if (!isChatMessageVisible(m, identity.id, identity.role)) return false
      if (filterCategory === 'rolls' && !['attack', 'check', 'structure', 'heat'].includes(m.category)) {
        return false
      }
      if (filterCategory === 'damage' && m.category !== 'damage') return false
      if (filterCategory === 'chat' && m.category !== 'chat' && m.category !== 'system') return false
      if (filterCategory === 'whisper' && !m.whisperTo) return false
      if (q) {
        const hay = `${m.senderName} ${m.title} ${m.detail}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  })

  function scrollToBottom() {
    requestAnimationFrame(() => {
      if (feedEl) {
        feedEl.scrollTop = feedEl.scrollHeight
      }
    })
  }

  onMount(() => {
    let unsub: (() => void) | undefined

    const init = async () => {
      identity = await resolvePlayerIdentity()
      if (!embedded) {
        await applyResponsiveActionSize()
      }
      await chat.start()
      await chat.resetUnreadBadge()
      unsub = chat.subscribe({
        onHistory: (list) => {
          messages = list
          scrollToBottom()
        },
        onClear: () => {
          messages = []
        },
      })
    }

    void init()
    const onResize = () => {
      if (!embedded) void applyResponsiveActionSize()
    }
    window.addEventListener('resize', onResize)

    return () => {
      window.removeEventListener('resize', onResize)
      unsub?.()
    }
  })

  async function submitInput(raw?: string) {
    const text = (raw ?? draft).trim()
    if (!text) return
    inputError = ''

    const parsed = parseChatCommand(text)
    if (parsed.kind === 'error') {
      inputError = parsed.error
      return
    }

    if (parsed.kind === 'clear') {
      await chat.clearHistory()
      draft = ''
      return
    }

    if (parsed.kind === 'whisper_gm') {
      await chat.sendMessage(
        createChatMessage({
          senderId: identity.id,
          senderName: identity.name,
          senderRole: identity.role,
          category: 'whisper',
          title: 'Sussurro para GM',
          detail: parsed.text,
          whisperTo: 'GM',
        })
      )
      draft = ''
      return
    }

    if (parsed.kind === 'roll') {
      await chat.sendMessage(
        createChatMessage({
          senderId: identity.id,
          senderName: identity.name,
          senderRole: identity.role,
          ...parsed.message,
        })
      )
      const vDice = extractVisualDiceFromDetail(parsed.message.detail)
      if (vDice.length > 0) {
        void emitDice3DRoll({
          actorName: identity.name,
          title: parsed.message.title,
          total: parsed.message.rollTotal,
          isCrit: parsed.message.isCrit,
          dice: vDice,
        })
      }
      draft = ''
      return
    }

    await chat.sendMessage(
      createChatMessage({
        senderId: identity.id,
        senderName: identity.name,
        senderRole: identity.role,
        category: 'chat',
        title: '',
        detail: parsed.text,
      })
    )
    draft = ''
  }

  function categoryLabel(cat: TableChatCategory): string {
    switch (cat) {
      case 'attack': return 'Ataque'
      case 'damage': return 'Dano'
      case 'check': return 'Teste'
      case 'structure': return 'Estrutura'
      case 'heat': return 'Calor'
      case 'whisper': return 'Sussurro'
      case 'system': return 'Sistema'
      default: return 'Chat'
    }
  }

  function formatTime(ts: number): string {
    try {
      return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    } catch {
      return ''
    }
  }
</script>

<div class="chat-shell" class:embedded>
  {#if !embedded}
    <header class="chat-header">
      <div class="brand">
        <span class="brand-title">LANCER</span>
        <span class="brand-role">{identity.role}</span>
      </div>
      <div class="header-actions">
        <button
          type="button"
          class="btn btn-primary btn-xs"
          onclick={() => (onNavigate ? onNavigate('hub') : void openOrShowSheetWindow({ view: 'hub' }))}
          title="Abrir Fichas e Modo Ativo"
        >
          Ficha
        </button>
        <button
          type="button"
          class="btn btn-xs"
          onclick={() => (onNavigate ? onNavigate('tracker') : void openOrShowSheetWindow({ view: 'tracker' }))}
          title="Abrir Combat Tracker"
        >
          Tracker
        </button>
        <button
          type="button"
          class="btn btn-xs"
          onclick={() => (onNavigate ? onNavigate('import') : void openAppModal({ view: 'import' }))}
          title="Importar Piloto, NPC ou Encontro"
        >
          Importar
        </button>
      </div>
    </header>
  {/if}

  <div class="chat-filters">
    <div class="filter-tabs" role="tablist">
      <button
        type="button"
        class="tab-btn"
        class:active={filterCategory === 'all'}
        onclick={() => (filterCategory = 'all')}
      >
        Todas
      </button>
      <button
        type="button"
        class="tab-btn"
        class:active={filterCategory === 'rolls'}
        onclick={() => (filterCategory = 'rolls')}
      >
        Rolagens
      </button>
      <button
        type="button"
        class="tab-btn"
        class:active={filterCategory === 'damage'}
        onclick={() => (filterCategory = 'damage')}
      >
        Dano
      </button>
      <button
        type="button"
        class="tab-btn"
        class:active={filterCategory === 'chat'}
        onclick={() => (filterCategory = 'chat')}
      >
        Chat
      </button>
      <button
        type="button"
        class="tab-btn"
        class:active={filterCategory === 'whisper'}
        onclick={() => (filterCategory = 'whisper')}
      >
        GM
      </button>
    </div>
    <input
      type="search"
      class="input search-input"
      placeholder="Filtrar mensagens..."
      bind:value={searchQuery}
    />
  </div>

  <main class="chat-feed" bind:this={feedEl}>
    {#if visibleMessages.length === 0}
      <div class="empty-state">
        Nenhuma mensagem ainda. Use <code>/r 1d20 +1acc</code>, <code>/r 2d6</code> ou <code>/w gm</code>.
      </div>
    {:else}
      {#each visibleMessages as msg (msg.id)}
        <article class="msg-card cat-{msg.category}">
          <div class="msg-head">
            <span class="msg-sender">{msg.senderName}</span>
            <span class="msg-meta">
              <span>{categoryLabel(msg.category)}</span>
              <span>{formatTime(msg.timestamp)}</span>
            </span>
          </div>

          {#if msg.title}
            <div class="msg-title">
              <span>{msg.title}</span>
              {#if msg.isCrit}
                <span class="crit-tag">CRÍTICO</span>
              {/if}
            </div>
          {/if}

          <div class="msg-body">
            {#if msg.rollTotal !== undefined}
              <div class="roll-row">
                <span class="roll-total mono">{msg.rollTotal}</span>
                <span class="roll-detail mono">{msg.detail}</span>
              </div>
            {:else}
              <p class="msg-text">{msg.detail}</p>
            {/if}
          </div>
        </article>
      {/each}
    {/if}
  </main>

  <footer class="chat-footer">
    <div class="quick-rolls">
      <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d20')}>1d20</button>
      <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d20 +1acc')}>+1P</button>
      <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d20 -1diff')}>-1D</button>
      <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d6')}>1d6</button>
      <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 2d6')}>2d6</button>
    </div>

    {#if inputError}
      <div class="error-banner">{inputError}</div>
    {/if}

    <form
      class="composer"
      onsubmit={(e) => {
        e.preventDefault()
        void submitInput()
      }}
    >
      <input
        type="text"
        class="input composer-input"
        placeholder="Mensagem, /r 1d20+2 +1acc, /w gm..."
        bind:value={draft}
      />
      <button type="submit" class="btn btn-accent">Enviar</button>
    </form>
  </footer>

  {#if !embedded}
    <Dice3DOverlay />
  {/if}
</div>

<style>
  .chat-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100%;
    background: var(--bg);
    color: var(--stark);
    overflow: hidden;
  }

  .chat-shell.embedded {
    height: 100%;
  }

  .chat-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    flex-shrink: 0;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .brand-title {
    font-weight: 800;
    letter-spacing: 0.1em;
    font-size: 13px;
    color: var(--stark);
  }

  .brand-role {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border: 1px solid var(--panel-border);
    color: var(--accent);
    text-transform: uppercase;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .chat-filters {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    flex-shrink: 0;
  }

  .filter-tabs {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tab-btn {
    padding: 3px 7px;
    font-size: 11px;
    font-weight: 600;
    background: transparent;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .tab-btn.active {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--stark);
  }

  .search-input {
    font-size: 12px;
    padding: 4px 8px;
  }

  .chat-feed {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .empty-state {
    margin: auto 0;
    text-align: center;
    color: var(--subtle);
    font-size: 12px;
    padding: 16px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
  }

  .empty-state code {
    color: var(--text);
    font-family: var(--font-mono);
  }

  .msg-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--panel-border);
    padding: 7px 9px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .msg-card.cat-attack { border-left-color: var(--accent); }
  .msg-card.cat-damage { border-left-color: var(--error); }
  .msg-card.cat-check { border-left-color: var(--secondary); }
  .msg-card.cat-structure { border-left-color: var(--warning); }
  .msg-card.cat-heat { border-left-color: var(--warning); }
  .msg-card.cat-whisper { border-left-color: var(--info); }

  .msg-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 11px;
  }

  .msg-sender {
    font-weight: 700;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .msg-meta {
    display: flex;
    gap: 6px;
    color: var(--subtle);
    font-size: 10px;
    text-transform: uppercase;
    flex-shrink: 0;
  }

  .msg-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 12px;
    font-weight: 700;
    color: var(--stark);
  }

  .crit-tag {
    font-size: 10px;
    font-weight: 800;
    color: var(--warning);
    border: 1px solid var(--warning);
    padding: 0 4px;
  }

  .roll-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .roll-total {
    font-size: 18px;
    font-weight: 800;
    color: var(--stark);
    min-width: 28px;
  }

  .roll-detail {
    font-size: 11px;
    color: var(--subtle);
    word-break: break-word;
  }

  .msg-text {
    margin: 0;
    font-size: 12px;
    color: var(--stark);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .chat-footer {
    border-top: 1px solid var(--panel-border);
    background: var(--surface);
    padding: 6px 10px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .quick-rolls {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .error-banner {
    font-size: 11px;
    color: var(--error);
    border: 1px solid var(--error);
    padding: 3px 6px;
    background: var(--bg);
  }

  .composer {
    display: flex;
    gap: 6px;
  }

  .composer-input {
    flex: 1 1 auto;
    font-size: 12px;
  }
</style>
