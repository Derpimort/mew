/* VIEW 5's drawing code, its own chunk (ghostLoad.ts loads it on the first
   hover or focus on an option): the dial's ghost arcs, the panel's line, and
   the models that place them and the day list's would-be rows. Main keeps
   the handlers that publish an option and the thin readers that mount these. */
export { DialGhostLayer, PreviewItems } from './ghostLayers'
export { dialGhosts, previewItems, previewRows } from './ghostModel'
