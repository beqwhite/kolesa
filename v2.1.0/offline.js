const byId = (id) => document.getElementById(id);
const status = (message) => { byId('offlineStatus').textContent = message; };

function ask(worker, type) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (value) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 8000);
    channel.port1.onmessage = ({ data }) => finish(data);
    try {
      worker.postMessage({ type }, [channel.port2]);
    } catch {
      finish(null);
    }
  });
}

export async function setupOffline(canUpdate) {
  if (!('serviceWorker' in navigator)) {
    status('Офлайн-режим недоступен в этом браузере.');
    return;
  }
  const serviceWorker = navigator.serviceWorker;
  const update = byId('applyUpdate');
  let applying = false;
  let checkId = 0;

  try {
    const registration = await serviceWorker.register('./sw.js', { updateViaCache: 'none' });

    async function check() {
      const current = ++checkId;
      const worker = serviceWorker.controller;
      const installing = registration.installing;
      const waiting = registration.waiting?.state === 'installed';
      byId('updateNotice').hidden = !waiting || !worker;
      if (!worker) {
        status(installing && installing.state !== 'redundant'
          ? 'Подготовка офлайн-режима…' : 'Офлайн-режим ещё не готов. Откройте приложение онлайн.');
        return;
      }
      const result = await ask(worker, 'check-cache');
      if (current !== checkId) return;
      status(result?.ready ? 'Готово к работе офлайн'
        : 'Офлайн-копия неполная. Подключитесь к интернету для восстановления.');
    }

    function watchInstall() {
      registration.installing?.addEventListener('statechange', check);
      check();
    }
    registration.addEventListener('updatefound', watchInstall);
    serviceWorker.addEventListener('controllerchange', () => {
      if (applying) location.reload();
      else check();
    });
    window.addEventListener('online', check);
    window.addEventListener('pageshow', (event) => { if (event.persisted) check(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });

    update.addEventListener('click', async () => {
      const waiting = registration.waiting;
      if (!waiting || applying || !canUpdate()) return;
      applying = true;
      update.disabled = true;
      const shell = document.querySelector('.shell');
      shell.inert = true;
      const result = await ask(waiting, 'apply-update');
      function unlock(message) {
        applying = false;
        shell.inert = false;
        update.disabled = false;
        update.focus({ preventScroll: true });
        byId('updateText').textContent = message;
      }
      if (!result?.applying) {
        unlock(result?.multiple
          ? 'Закройте другие окна приложения, затем нажмите «Обновить приложение» снова.'
          : 'Обновление пока недоступно. Повторите попытку.');
      } else {
        setTimeout(() => {
          if (applying) unlock('Обновление задержалось. Закройте приложение и откройте его снова.');
        }, 8000);
      }
    });
    watchInstall();
  } catch {
    status('Не удалось подготовить офлайн-режим. Откройте приложение онлайн.');
  }
}
