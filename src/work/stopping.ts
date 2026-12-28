/** Apart, because the operations also say it and the signals of this folder read them. */
export const STOPPING = 'Esta máquina está parando. Mande de novo quando ela voltar.'
/** How the machine gives up a stop that nobody asked for, by the services it belongs to. Whoever asks for something, in the panel or at the terminal, calls it before anything is refused. */
export const givesUp = new WeakMap<object, () => void>()
