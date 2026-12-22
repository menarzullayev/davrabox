import { contextBridge, ipcRenderer } from 'electron';

// Bridge of the local screen-picker page (static/picker.html): it may ask for its texts and sources and answer once.
// The main process checks that both messages come from the picker window and that the answer is an offered id.
contextBridge.exposeInMainWorld(
  'sammeetPicker',
  Object.freeze({
    init: (): Promise<unknown> => ipcRenderer.invoke('sammeet:picker-init'),
    choose: (id: unknown) => ipcRenderer.send('sammeet:picker-choose', typeof id === 'string' ? id : null),
  }),
);
