<script lang="ts">
  import { onMount } from 'svelte'
  import {
    applyRepositionedSheet,
    cancelDragOverlay,
    clampSheetPosition,
    computeSafeMargins,
  } from '@lancer-lite/obr'

  const qs = new URLSearchParams(window.location.search)
  const ghostW = Math.max(260, Number(qs.get('w')) || 520)
  const ghostH = Math.max(300, Number(qs.get('h')) || 660)

  let left = $state(Number(qs.get('l')) || 90)
  let top = $state(Number(qs.get('t')) || 64)
  let dragging = $state(false)
  let applying = $state(false)
  let dragOffsetX = 0
  let dragOffsetY = 0
  let movedDuringDrag = false

  function clampCurrent(nextLeft: number, nextTop: number) {
    const vp = { width: window.innerWidth, height: window.innerHeight }
    const clamped = clampSheetPosition(
      { left: nextLeft, top: nextTop },
      { width: ghostW, height: ghostH },
      vp
    )
    left = clamped.left
    top = clamped.top
  }

  function applyPreset(preset: 'left' | 'center' | 'right') {
    const vp = { width: window.innerWidth, height: window.innerHeight }
    const m = computeSafeMargins(vp)
    if (preset === 'left') {
      clampCurrent(m.left, m.top)
    } else if (preset === 'right') {
      clampCurrent(vp.width - m.right - ghostW, m.top)
    } else {
      clampCurrent(Math.round((vp.width - ghostW) / 2), Math.round((vp.height - ghostH) / 2))
    }
  }

  function onPointerDown(e: PointerEvent) {
    if (applying || e.button !== 0) return
    dragging = true
    movedDuringDrag = false
    dragOffsetX = e.clientX - left
    dragOffsetY = e.clientY - top
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return
    movedDuringDrag = true
    clampCurrent(e.clientX - dragOffsetX, e.clientY - dragOffsetY)
  }

  function onPointerUp(e: PointerEvent) {
    if (!dragging) return
    dragging = false
    try {
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
  }

  function handleBackdropClick(e: MouseEvent) {
    if (applying || movedDuringDrag) {
      movedDuringDrag = false
      return
    }
    if (e.target === e.currentTarget) {
      void cancelDragOverlay()
    }
  }

  async function confirmPosition() {
    if (applying) return
    applying = true
    try {
      await applyRepositionedSheet({ left, top })
    } finally {
      applying = false
    }
  }

  onMount(() => {
    clampCurrent(left, top)
    const onResize = () => clampCurrent(left, top)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void cancelDragOverlay()
      if (e.key === 'Enter') void confirmPosition()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKey)
    }
  })
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="overlay-backdrop" onclick={handleBackdropClick}>
  <div class="toolbar" onclick={(e) => e.stopPropagation()}>
    <span class="hint">Arraste o quadro para reposicionar a janela</span>
    <div class="toolbar-actions">
      <button type="button" class="btn btn-xs" disabled={applying} onclick={() => applyPreset('left')}>
        Esquerda
      </button>
      <button type="button" class="btn btn-xs" disabled={applying} onclick={() => applyPreset('center')}>
        Centro
      </button>
      <button type="button" class="btn btn-xs" disabled={applying} onclick={() => applyPreset('right')}>
        Direita
      </button>
      <button type="button" class="btn btn-xs btn-accent" disabled={applying} onclick={() => void confirmPosition()}>
        {applying ? 'Aplicando...' : 'Aplicar'}
      </button>
      <button type="button" class="btn btn-xs" disabled={applying} onclick={() => void cancelDragOverlay()}>
        Cancelar
      </button>
    </div>
  </div>

  <div
    class="ghost-frame"
    class:dragging
    style="width: {ghostW}px; height: {ghostH}px; transform: translate3d({left}px, {top}px, 0);"
    onclick={(e) => e.stopPropagation()}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
  >
    <div class="ghost-head">
      <span>JANELA DA FICHA ({ghostW}×{ghostH})</span>
      <span class="mono">X:{left} Y:{top}</span>
    </div>
    <div class="ghost-center">Arraste aqui e clique em Aplicar (ou pressione Enter)</div>
  </div>
</div>

<style>
  :global(html),
  :global(body) {
    background: transparent !important;
  }

  .overlay-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(17, 21, 28, 0.42);
    overflow: hidden;
    user-select: none;
  }

  .toolbar {
    position: fixed;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 12px;
    background: var(--surface);
    border: 1px solid var(--accent);
  }

  .hint {
    font-size: 12px;
    color: var(--text);
    font-weight: 600;
  }

  .toolbar-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .ghost-frame {
    position: fixed;
    top: 0;
    left: 0;
    background: rgba(22, 28, 39, 0.82);
    border: 2px solid var(--accent);
    cursor: grab;
    touch-action: none;
    display: flex;
    flex-direction: column;
    will-change: transform;
  }

  .ghost-frame.dragging {
    cursor: grabbing;
    border-color: var(--secondary);
  }

  .ghost-head {
    display: flex;
    justify-content: space-between;
    padding: 8px 12px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
    font-size: 11px;
    font-weight: 700;
    color: var(--stark);
  }

  .ghost-center {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--subtle);
    font-size: 13px;
  }
</style>
