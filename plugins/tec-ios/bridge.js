(() => {
  'use strict';

  const calls = new Map();
  const {preferences, version} = window.__tecIOSDefaults;
  delete window.__tecIOSDefaults;
  const storage = new Map(Object.entries(preferences));
  const page = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  let sequence = 0;

  function call(type, input) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = setTimeout(() => {
        calls.delete(id);
        reject(new Error('TEC could not connect. Try again.'));
      }, type === 'push' && input.action === 'enable' ? 120000 :
        type === 'live' && input.action === 'start' ? 85000 : 35000);
      calls.set(id, result => {
        clearTimeout(timeout);
        calls.delete(id);
        if (result.transportError) reject(new Error(result.transportError));
        else resolve(result);
      });
      try {
        window.webkit.messageHandlers.tecMember.postMessage({page, id, type, input});
      } catch (error) {
        clearTimeout(timeout);
        calls.delete(id);
        reject(error);
      }
    });
  }

  function readUpload(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('TEC could not read this photo.'));
      reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
      reader.readAsDataURL(file);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const footer = document.getElementById('tec-app-version');
    if (footer && version) {
      footer.textContent = version;
      footer.hidden = false;
    }
  }, {once: true});

  window.TecIOS = {
    printGarage(html) { return call('printGarage', {html}); },
    openWeatherSettings() { return call('openWeatherSettings', {}); },
    weatherStations() { return call('weatherStations', {}); },
    weatherLocation(ask) { return call('weatherLocation', {ask}); },
    storage: {
      getItem: key => storage.get(key) ?? null,
      setItem(key, value) {
        const text = String(value);
        storage.set(key, text);
        void call('preference', {key, value: text}).catch(() => {});
      },
      removeItem(key) {
        storage.delete(key);
        void call('preference', {key}).catch(() => {});
      }
    },
    uuid() {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
      return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
    },
    complete(replyPage, id, result) {
      if (replyPage === page) calls.get(id)?.(result);
    },
    push(input) { return call('push', input); },
    async request(path, options = {}) {
      const input = {path, method: options.method || 'GET'};
      if (options.body instanceof FormData) {
        const file = options.body.get('file');
        if (!(file instanceof File) || file.size > 20 * 1024 * 1024) {
          throw new Error('Choose an image smaller than 20 MB.');
        }
        input.upload = {
          name: file.name,
          mime: file.type,
          kind: options.body.get('kind'),
          eventId: options.body.get('eventId'),
          caption: options.body.get('caption'),
          data: await readUpload(file)
        };
      } else if (typeof options.body === 'string') {
        input.body = options.body;
      }
      const {status, data} = await call('api', input);
      return {
        status,
        ok: status >= 200 && status < 300,
        async json() { return data; }
      };
    }
  };

  window.TecAppleMap = {
    onmessage: null,
    postMessage(message) {
      const input = JSON.parse(message);
      void call('map', input).catch(() => {
        this.onmessage?.({data:'tiles-pending'});
      });
    },
    emit(data) {
      this.onmessage?.({data});
    }
  };

  window.TecIOSLiveMap = {
    onmessage: null,
    async postMessage(message) {
      const input = JSON.parse(message);
      let result;
      try {
        result = await call('live', input);
      } catch (error) {
        result = {error: error.message};
      }
      this.onmessage?.({data: JSON.stringify({...result, requestId: input.requestId})});
    }
  };
})();
