import '../styles/tokens.css'
import { mount } from 'svelte'
import Dice3DOverlay from '../components/hud/Dice3DOverlay.svelte'

const target = document.getElementById('app')
if (target) {
  mount(Dice3DOverlay, {
    target,
    props: { standalone: true },
  })
}
