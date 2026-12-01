(() => {
  if (window.__fnfCompanionPageHook) {
    return;
  }
  window.__fnfCompanionPageHook = true;

  const NETWORK_EVENT = "fnf-companion-network";
  const CONTROL_EVENT = "fnf-companion-control";
  const MAX_BODY_CHARS = 50000;
  const MAX_HEADER_CHARS = 2000;
  const SENSITIVE_NAME = /authorization|proxy-authorization|cookie|set-cookie|password|passwd|secret|token|session|csrf|xsrf|signature|access[-_]?key|refresh[-_]?key|private[-_]?key|api[-_]?key/i;
  const SENSITIVE_URL_PARAMETER = /authorization|cookie|password|passwd|secret|token|session|csrf|xsrf|signature|sig|access[-_]?key|refresh[-_]?key|private[-_]?key|api[-_]?key/i;
  const REDACTED = "[REDACTED]";
  const BINARY = "[binary data omitted]";
  let captureEnabled = false;

  function cap(value, limit) {
    const text = String(value == null ? "" : value);
    if (text.length <= limit) {
      return text;
    }
    return `${text.slice(0, limit)}\n...[truncated ${text.length - limit} characters]`;
  }

  function safeUrl(value) {
    try {
      const url = new URL(String(value), location.href);
      for (const [name] of url.searchParams) {
        if (SENSITIVE_URL_PARAMETER.test(name)) {
          url.searchParams.set(name, REDACTED);
        }
      }
      return url.href;
    } catch (error) {
      return cap(value, 2000);
    }
  }

  function sanitizeValue(value, depth = 0) {
    if (depth > 6) {
      return "[nested value omitted]";
    }
    if (value == null || typeof value === "boolean" || typeof value === "number") {
      return value;
    }
    if (typeof value === "string") {
      return redactText(value);
    }
    if (value instanceof ArrayBuffer) {
      return `${BINARY} (${value.byteLength} bytes)`;
    }
    if (ArrayBuffer.isView(value)) {
      return `${BINARY} (${value.byteLength} bytes)`;
    }
    if (Array.isArray(value)) {
      return value.slice(0, 100).map((item) => sanitizeValue(item, depth + 1));
    }
    if (typeof value === "object") {
      const result = {};
      for (const key of Object.keys(value).slice(0, 200)) {
        result[key] = SENSITIVE_NAME.test(key) ? REDACTED : sanitizeValue(value[key], depth + 1);
      }
      return result;
    }
    return String(value);
  }

  function redactText(value) {
    const text = String(value == null ? "" : value);
    const trimmed = text.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        return cap(JSON.stringify(sanitizeValue(JSON.parse(trimmed))), MAX_BODY_CHARS);
      } catch (error) {
        // Keep non-JSON text handling below.
      }
    }

    return cap(text
      .replace(/(bearer\s+)[^\s,;]+/gi, `$1${REDACTED}`)
      .replace(/(basic\s+)[^\s,;]+/gi, `$1${REDACTED}`)
      .replace(/(["']?(?:authorization|cookie|set-cookie|password|passwd|secret|token|session|csrf|xsrf|signature)["']?\s*[:=]\s*["']?)[^"'&,\s}]+/gi, `$1${REDACTED}`), MAX_BODY_CHARS);
  }

  function sanitizeHeaders(headers) {
    const result = {};
    if (!headers) {
      return result;
    }

    try {
      if (typeof headers.forEach === "function") {
        headers.forEach((value, name) => {
          result[String(name).toLowerCase()] = SENSITIVE_NAME.test(name) ? REDACTED : cap(value, MAX_HEADER_CHARS);
        });
        return result;
      }

      for (const name of Object.keys(headers)) {
        const value = headers[name];
        result[String(name).toLowerCase()] = SENSITIVE_NAME.test(name) ? REDACTED : cap(value, MAX_HEADER_CHARS);
      }
    } catch (error) {
      result["[header read error]"] = cap(error && error.message || error, MAX_HEADER_CHARS);
    }

    return result;
  }

  function parseRawHeaders(rawHeaders) {
    const headers = {};
    String(rawHeaders || "").split(/\r?\n/).forEach((line) => {
      const separator = line.indexOf(":");
      if (separator <= 0) {
        return;
      }
      const name = line.slice(0, separator).trim().toLowerCase();
      const value = line.slice(separator + 1).trim();
      headers[name] = SENSITIVE_NAME.test(name) ? REDACTED : cap(value, MAX_HEADER_CHARS);
    });
    return headers;
  }

  function emit(record) {
    if (!captureEnabled) {
      return;
    }

    try {
      const detail = JSON.stringify({
        ...record,
        capturedAt: new Date().toISOString()
      });
      window.dispatchEvent(new CustomEvent(NETWORK_EVENT, { detail }));
    } catch (error) {
      window.dispatchEvent(new CustomEvent(NETWORK_EVENT, {
        detail: JSON.stringify({
          kind: "hook-error",
          error: cap(error && error.message || error, MAX_BODY_CHARS),
          capturedAt: new Date().toISOString()
        })
      }));
    }
  }

  function requestDetails(input, init) {
    try {
      const request = input instanceof Request ? input : new Request(input, init);
      return {
        url: safeUrl(request.url),
        method: request.method,
        headers: sanitizeHeaders(request.headers)
      };
    } catch (error) {
      return {
        url: safeUrl(input),
        method: init && init.method ? String(init.method).toUpperCase() : "GET",
        headers: sanitizeHeaders(init && init.headers),
        requestError: cap(error && error.message || error, MAX_BODY_CHARS)
      };
    }
  }

  async function requestBody(input, init) {
    try {
      if (init && typeof init.body === "string") {
        return redactText(init.body);
      }
      if (input instanceof Request && input.method !== "GET" && input.method !== "HEAD") {
        return redactText(await input.clone().text());
      }
    } catch (error) {
      return `[request body unavailable: ${cap(error && error.message || error, 500)}]`;
    }
    return undefined;
  }

  async function responseBody(response) {
    try {
      return redactText(await response.clone().text());
    } catch (error) {
      return `[response body unavailable: ${cap(error && error.message || error, 500)}]`;
    }
  }

  function installFetchHook() {
    if (typeof window.fetch !== "function") {
      return;
    }

    const originalFetch = window.fetch;
    window.fetch = function fnfFetch(input, init) {
      const started = performance.now();
      const request = requestDetails(input, init);
      const requestBodyPromise = requestBody(input, init);

      return originalFetch.apply(this, arguments).then((response) => {
        Promise.all([requestBodyPromise, responseBody(response)]).then(([body, responseText]) => {
          emit({
            kind: "fetch",
            ...request,
            status: response.status,
            statusText: response.statusText,
            ok: response.ok,
            responseUrl: safeUrl(response.url),
            responseType: response.type,
            responseHeaders: sanitizeHeaders(response.headers),
            requestBody: body,
            responseBody: responseText,
            durationMs: Math.round(performance.now() - started)
          });
        });
        return response;
      }, (error) => {
        requestBodyPromise.then((body) => emit({
          kind: "fetch",
          ...request,
          error: cap(error && error.message || error, MAX_BODY_CHARS),
          requestBody: body,
          durationMs: Math.round(performance.now() - started)
        }));
        throw error;
      });
    };
  }

  function installXhrHook() {
    if (!window.XMLHttpRequest) {
      return;
    }

    const OriginalXHR = window.XMLHttpRequest;
    const originalOpen = OriginalXHR.prototype.open;
    const originalSetRequestHeader = OriginalXHR.prototype.setRequestHeader;
    const originalSend = OriginalXHR.prototype.send;
    const metadata = new WeakMap();

    OriginalXHR.prototype.open = function fnfOpen(method, url) {
      metadata.set(this, {
        method: String(method || "GET").toUpperCase(),
        url: safeUrl(url),
        headers: {},
        started: 0
      });
      return originalOpen.apply(this, arguments);
    };

    OriginalXHR.prototype.setRequestHeader = function fnfSetRequestHeader(name, value) {
      const entry = metadata.get(this);
      if (entry) {
        entry.headers[String(name).toLowerCase()] = SENSITIVE_NAME.test(name) ? REDACTED : cap(value, MAX_HEADER_CHARS);
      }
      return originalSetRequestHeader.apply(this, arguments);
    };

    OriginalXHR.prototype.send = function fnfSend(body) {
      const xhr = this;
      const entry = metadata.get(xhr) || {
        method: "GET",
        url: safeUrl(location.href),
        headers: {},
        started: 0
      };
      entry.started = performance.now();
      metadata.set(xhr, entry);

      xhr.addEventListener("loadend", function onLoadEnd() {
        let responseText;
        try {
          if (xhr.responseType === "" || xhr.responseType === "text") {
            responseText = redactText(xhr.responseText);
          } else if (xhr.responseType === "json") {
            responseText = cap(JSON.stringify(sanitizeValue(xhr.response)), MAX_BODY_CHARS);
          } else if (xhr.response instanceof ArrayBuffer) {
            responseText = `${BINARY} (${xhr.response.byteLength} bytes)`;
          } else if (xhr.response instanceof Blob) {
            responseText = `${BINARY} (${xhr.response.size} bytes)`;
          }
        } catch (error) {
          responseText = `[response body unavailable: ${cap(error && error.message || error, 500)}]`;
        }

        emit({
          kind: "xhr",
          method: entry.method,
          url: entry.url,
          requestHeaders: entry.headers,
          requestBody: typeof body === "string" ? redactText(body) : undefined,
          status: xhr.status,
          statusText: cap(xhr.statusText, 500),
          responseUrl: safeUrl(xhr.responseURL || entry.url),
          responseHeaders: parseRawHeaders(xhr.getAllResponseHeaders()),
          responseBody: responseText,
          readyState: xhr.readyState,
          durationMs: Math.round(performance.now() - entry.started)
        });
      }, { once: true });

      return originalSend.apply(this, arguments);
    };
  }

  function websocketData(value) {
    if (typeof value === "string") {
      return redactText(value);
    }
    if (value instanceof ArrayBuffer) {
      return `${BINARY} (${value.byteLength} bytes)`;
    }
    if (ArrayBuffer.isView(value)) {
      return `${BINARY} (${value.byteLength} bytes)`;
    }
    if (value instanceof Blob) {
      return `${BINARY} (${value.size} bytes)`;
    }
    return sanitizeValue(value);
  }

  function installWebSocketHook() {
    if (typeof window.WebSocket !== "function") {
      return;
    }

    const OriginalWebSocket = window.WebSocket;
    const originalSend = OriginalWebSocket.prototype.send;
    const sockets = new WeakMap();

    function FnfWebSocket(url, protocols) {
      const socket = protocols === undefined
        ? new OriginalWebSocket(url)
        : new OriginalWebSocket(url, protocols);
      const entry = {
        url: safeUrl(url),
        started: performance.now()
      };
      sockets.set(socket, entry);

      emit({ kind: "websocket", event: "connect", url: entry.url });
      socket.addEventListener("message", (event) => {
        emit({
          kind: "websocket",
          event: "message",
          direction: "received",
          url: entry.url,
          data: websocketData(event.data),
          durationMs: Math.round(performance.now() - entry.started)
        });
      });
      socket.addEventListener("close", (event) => {
        emit({
          kind: "websocket",
          event: "close",
          url: entry.url,
          code: event.code,
          reason: redactText(event.reason),
          clean: event.wasClean
        });
      });
      socket.addEventListener("error", () => {
        emit({ kind: "websocket", event: "error", url: entry.url });
      });
      return socket;
    }

    FnfWebSocket.prototype = OriginalWebSocket.prototype;
    Object.defineProperties(FnfWebSocket, {
      CONNECTING: { value: OriginalWebSocket.CONNECTING },
      OPEN: { value: OriginalWebSocket.OPEN },
      CLOSING: { value: OriginalWebSocket.CLOSING },
      CLOSED: { value: OriginalWebSocket.CLOSED }
    });
    OriginalWebSocket.prototype.send = function fnfWebSocketSend(data) {
      const entry = sockets.get(this);
      if (entry) {
        emit({
          kind: "websocket",
          event: "message",
          direction: "sent",
          url: entry.url,
          data: websocketData(data)
        });
      }
      return originalSend.apply(this, arguments);
    };

    window.WebSocket = FnfWebSocket;
  }

  window.addEventListener(CONTROL_EVENT, (event) => {
    try {
      const detail = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail;
      captureEnabled = detail && detail.action === "start";
    } catch (error) {
      captureEnabled = false;
    }
  });

  installFetchHook();
  installXhrHook();
  installWebSocketHook();
})();
