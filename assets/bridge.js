const desktop = (() => {
  const commands = {session:'has_session', login:'open_onvio_login', logout:'sign_out', read:'messenger_read'};
  async function invoke(action,path) {
    try {
      return await window.__TAURI__.core.invoke(commands[action],path ? {path} : {});
    } catch (failure) {
      throw Object.assign(new Error(failure?.message || 'O aplicativo não concluiu a operação.'),{status:failure?.status});
    }
  }
  let reader;
  async function snapshot(progress,onList) {
    if (!reader) reader = (await import('./messenger.mjs')).createReader();
    return reader(path=>invoke('read',path),Date.now(),progress,onList);
  }
  return {invoke,snapshot,reset:()=>{reader=null;}};
})();
