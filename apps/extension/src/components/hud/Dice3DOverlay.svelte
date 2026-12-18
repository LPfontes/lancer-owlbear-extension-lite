<script lang="ts">
  import { onMount, tick } from 'svelte'
  import {
    subscribeDice3DPreference,
    subscribeDice3DRolls,
    isDice3DEnabled,
    type Dice3DRollEvent,
  } from '../../lib/dice3d/dice3dStore.ts'
  import type { Dice3DRenderer } from '../../lib/dice3d/dice3dEngine.ts'

  const TRAY_WIDTH = 300
  const TRAY_HEIGHT = 250

  let enabled = $state(isDice3DEnabled())
  let visible = $state(false)
  let settled = $state(false)
  let currentRoll = $state<Dice3DRollEvent | null>(null)
  let canvasEl = $state<HTMLCanvasElement | null>(null)

  let renderer: Dice3DRenderer | null = null
  let rendererCanvas: HTMLCanvasElement | null = null
  let rollSeq = 0
  let hideTimer: ReturnType<typeof setTimeout> | null = null

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
  }

  function dismissTray() {
    clearHideTimer()
    visible = false
  }

  function resetRenderer() {
    renderer?.dispose()
    renderer = null
    rendererCanvas = null
  }

  function attachContextLostGuard(canvas: HTMLCanvasElement) {
    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault()
        resetRenderer()
      },
      { once: true }
    )
  }

  async function playRoll(event: Dice3DRollEvent) {
    if (!enabled) return
    const token = ++rollSeq
    clearHideTimer()
    currentRoll = event
    settled = false
    visible = true

    await tick()
    if (token !== rollSeq || !canvasEl) return

    if (renderer && rendererCanvas !== canvasEl) {
      resetRenderer()
    }

    if (!renderer) {
      const { Dice3DRenderer } = await import('../../lib/dice3d/dice3dEngine.ts')
      if (token !== rollSeq || !canvasEl) return
      const created = await Dice3DRenderer.create(canvasEl, TRAY_WIDTH, TRAY_HEIGHT)
      if (token !== rollSeq) {
        created?.dispose()
        return
      }
      renderer = created
      if (renderer && canvasEl) {
        rendererCanvas = canvasEl
        attachContextLostGuard(canvasEl)
      }
    }

    if (!renderer) {
      visible = false
      return
    }

    await renderer.rollDice(event.dice, () => {
      if (token !== rollSeq) return
      settled = true
      clearHideTimer()
      hideTimer = setTimeout(() => {
        visible = false
      }, 4200)
    })
  }

  onMount(() => {
    const unsubRolls = subscribeDice3DRolls((ev) => {
      void playRoll(ev)
    })
    const unsubPref = subscribeDice3DPreference((next) => {
      enabled = next
      if (!next) dismissTray()
    })

    return () => {
      unsubRolls()
      unsubPref()
      clearHideTimer()
      resetRenderer()
    }
  })
</script>

{#if currentRoll}
  <button
    type="button"
    class="dice3d-tray"
    class:is-hidden={!visible}
    class:is-crit={Boolean(currentRoll.isCrit)}
    aria-live="polite"
    aria-hidden={!visible}
    title="Clique para fechar a bandeja 3D"
    onclick={dismissTray}
  >
    <div class="tray-head">
      <span class="tray-actor">{currentRoll.actorName}</span>
      <span class="tray-title">{currentRoll.title}</span>
    </div>

    <div class="tray-canvas-wrap">
      <canvas bind:this={canvasEl} width={TRAY_WIDTH} height={TRAY_HEIGHT} class="tray-canvas"></canvas>
    </div>

    <div class="tray-foot mono">
      <span class="tray-dice">
        {currentRoll.dice.map((d) => `${d.value}`).join(' · ')}
      </span>
      {#if settled && currentRoll.total !== undefined}
        <strong class="tray-total">
          TOTAL: {currentRoll.total}{currentRoll.isCrit ? ' [CRÍT]' : ''}
        </strong>
      {:else}
        <span class="tray-rolling">ROLANDO...</span>
      {/if}
    </div>
  </button>
{/if}

<style>
  .dice3d-tray {
    position: fixed;
    right: 10px;
    bottom: 44px;
    width: 302px;
    max-width: calc(100vw - 20px);
    padding: 0;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-top: 2px solid var(--secondary);
    border-radius: 0;
    z-index: 160;
    cursor: pointer;
    user-select: none;
    display: flex;
    flex-direction: column;
    text-align: left;
  }

  .dice3d-tray.is-hidden {
    display: none;
  }

  .dice3d-tray.is-crit {
    border-top-color: var(--warning);
  }

  .tray-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 4px 8px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
    font-size: 10px;
  }

  .tray-actor {
    font-weight: 800;
    color: var(--stark);
    text-transform: uppercase;
    white-space: nowrap;
  }

  .tray-title {
    color: var(--subtle);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tray-canvas-wrap {
    width: 100%;
    height: 250px;
    background: var(--bg);
    display: block;
    overflow: hidden;
  }

  .tray-canvas {
    width: 100%;
    height: 250px;
    display: block;
  }

  .tray-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 4px 8px;
    background: var(--surface);
    border-top: 1px solid var(--panel-border);
    font-size: 11px;
  }

  .tray-dice {
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tray-total {
    color: var(--stark);
    flex-shrink: 0;
  }

  .dice3d-tray.is-crit .tray-total {
    color: var(--warning);
  }

  .tray-rolling {
    color: var(--secondary);
    font-size: 10px;
    font-weight: 700;
    flex-shrink: 0;
  }
</style>
