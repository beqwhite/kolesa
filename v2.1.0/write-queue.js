import { KEYS } from './storage.js';

// IndexedDB is used only as a cross-tab mutex in browsers without Web Locks.
function transactionLock(indexedDB, apply) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('beqwhite:kolesa:locks', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore('course');
    request.onerror = () => reject(new Error('Не удалось согласовать запись между вкладками.'));
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Закройте другие окна приложения и повторите действие.'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      const transaction = db.transaction('course', 'readwrite');
      const lock = transaction.objectStore('course').get(KEYS.state);
      lock.onsuccess = () => {
        try {
          // No application data is written to IndexedDB.
          const result = apply();
          resolve(result);
        } catch (error) {
          reject(error);
        }
      };
      transaction.onabort = () => {
        db.close();
        reject(new Error('Не удалось согласовать запись между вкладками.'));
      };
      transaction.oncomplete = () => db.close();
    };
  });
}

export function createWriteQueue(platform = globalThis) {
  let pending = Promise.resolve();
  return (apply) => {
    const task = pending.then(() => {
      if (typeof platform.navigator?.locks?.request === 'function') {
        return platform.navigator.locks.request(KEYS.state, apply);
      }
      if (platform.indexedDB) return transactionLock(platform.indexedDB, apply);
      throw new Error('Безопасная запись недоступна: браузер не предоставляет Web Locks или IndexedDB. Данные можно просмотреть и экспортировать.');
    });
    pending = task.catch(() => {});
    return task;
  };
}
