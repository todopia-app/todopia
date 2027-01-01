/**
 * Enter as the end of what somebody writes. In Japanese, Korean and Chinese it first picks the word that is being typed, and must
 * send nothing then. Safari has already ended the composition when it reports the key; only the old code 229 still tells.
 */
export const isEnter = (event: Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode'>): boolean => event.key === 'Enter' && !event.isComposing && event.keyCode !== 229;
