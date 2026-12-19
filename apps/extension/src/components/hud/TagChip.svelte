<script lang="ts">
  interface TagChipInput {
    id?: string
    name: string
    description?: string
  }

  interface Props {
    tag: TagChipInput
    variant?: 'default' | 'compact'
  }

  let { tag, variant = 'default' }: Props = $props()

  let chipEl = $state<HTMLElement | null>(null)
  let open = $state(false)
  let pos = $state<{ left: number; top: number; placement: 'above' | 'below' }>({
    left: 8,
    top: 8,
    placement: 'above',
  })

  const TOOLTIP_WIDTH = 250
  const desc = $derived((tag.description ?? '').trim())

  function updatePosition() {
    if (!chipEl || typeof window === 'undefined') return
    const rect = chipEl.getBoundingClientRect()
    const vw = window.innerWidth || 480
    const maxW = Math.min(TOOLTIP_WIDTH, vw - 16)
    const centerX = rect.left + rect.width / 2
    const left = Math.round(Math.max(8, Math.min(vw - maxW - 8, centerX - maxW / 2)))
    const placement: 'above' | 'below' = rect.top > 110 ? 'above' : 'below'
    const top = Math.round(placement === 'above' ? rect.top - 6 : rect.bottom + 6)
    pos = { left, top, placement }
  }

  function show() {
    if (!desc) return
    updatePosition()
    open = true
  }

  function hide() {
    open = false
  }
</script>

<svelte:window onscroll={hide} />

{#if desc}
  <span
    bind:this={chipEl}
    class="tag-chip has-desc"
    class:is-compact={variant === 'compact'}
    tabindex="0"
    role="button"
    aria-label={`${tag.name}: ${desc}`}
    onmouseenter={show}
    onmouseleave={hide}
    onfocus={show}
    onblur={hide}
    onkeydown={(e) => {
      if (e.key === 'Escape') hide()
    }}
  >
    {tag.name}
  </span>

  {#if open}
    <div
      class="tag-tooltip"
      class:is-above={pos.placement === 'above'}
      style:left={`${pos.left}px`}
      style:top={`${pos.top}px`}
      role="tooltip"
    >
      <div class="tag-tooltip-head">{tag.name}</div>
      <div class="tag-tooltip-body">{desc}</div>
    </div>
  {/if}
{:else}
  <span class="tag-chip" class:is-compact={variant === 'compact'}>
    {tag.name}
  </span>
{/if}

<style>
  .tag-chip {
    font-size: 12px;
    padding: 4px 6px;
    background: #802932;
    color: var(--text);
    font-weight: 600;

  }

  .tag-chip.is-compact {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    background: var(--surface);
    color: var(--text);
  }

  .tag-chip.has-desc {
    cursor: help;
    border-bottom-color: var(--secondary);
    color: var(--text);
  }

  .tag-chip.has-desc:hover,
  .tag-chip.has-desc:focus-visible {
    background: var(--surface-hover);
    border-color: var(--secondary);
    color: var(--stark);
    outline: none;
  }

  .tag-tooltip {
    position: fixed;
    z-index: 9999;
    width: 400px;
    max-width: calc(100vw - 16px);
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-top: 2px solid var(--secondary);
    border-radius: 0;
    pointer-events: none;
    text-align: left;
  }

  .tag-tooltip.is-above {
    transform: translateY(-100%);
  }

  .tag-tooltip-head {
    padding: 4px 8px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--stark);
  }

  .tag-tooltip-body {
    padding: 6px 8px;
    font-size: 11px;
    font-weight: 400;
    line-height: 1.4;
    color: var(--text);
    text-transform: none;
    white-space: normal;
    word-break: break-word;
  }
</style>
