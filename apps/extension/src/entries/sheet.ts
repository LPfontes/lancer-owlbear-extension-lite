import '../styles/tokens.css'
import { mount } from 'svelte'
import SheetApp from '../components/SheetApp.svelte'

const target = document.getElementById('app')
if (target) {
  mount(SheetApp, { target })
}
