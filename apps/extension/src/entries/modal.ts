import '../styles/tokens.css'
import { mount } from 'svelte'
import ModalApp from '../components/modal/ModalApp.svelte'

const target = document.getElementById('app')
if (target) {
  mount(ModalApp, { target })
}
