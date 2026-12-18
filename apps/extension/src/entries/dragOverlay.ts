import '../styles/tokens.css'
import { mount } from 'svelte'
import DragOverlay from '../components/DragOverlay.svelte'

const target = document.getElementById('app')
if (target) {
  mount(DragOverlay, { target })
}
