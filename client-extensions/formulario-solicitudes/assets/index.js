(() => {
	'use strict';

	const SUPABASE_URL = 'tu-project-url';
	const SUPABASE_ANON_KEY = 'tu-anon-key';
	const SUPABASE_TABLE = 'solicitudes';

	const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';

	const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

	const CATEGORIES = [
		{label: 'Soporte Técnico', value: 'soporte_tecnico'},
		{label: 'Consulta General', value: 'consulta_general'},
		{label: 'Solicitud de Información', value: 'solicitud_informacion'},
		{label: 'Reporte de Error', value: 'reporte_error'},
		{label: 'Mejora / Sugerencia', value: 'mejora_sugerencia'},
	];

	const escapeHTML = (str) =>
		String(str)
			.replaceAll('&', '&')
			.replaceAll('<', '<')
			.replaceAll('>', '>')
			.replaceAll('"', '"')
			.replaceAll("'", '&#039;');

	const uuidv4 = () => {
		// RFC4122 v4 via crypto
		const bytes = crypto.getRandomValues(new Uint8Array(16));
		bytes[6] = (bytes[6] & 0x0f) | 0x40;
		bytes[8] = (bytes[8] & 0x3f) | 0x80;
		const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
		return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
	};

	const getAuthToken = () => {
		// Liferay CSRF token (p_auth). Available in authenticated pages.
		try {
			if (typeof Liferay !== 'undefined') {
				return Liferay.authToken || (Liferay.ThemeDisplay && Liferay.ThemeDisplay.getAuthToken && Liferay.ThemeDisplay.getAuthToken());
			}
		}
		catch (_e) {}
		return null;
	};

	const liferayFetch = async (url, options = {}) => {
		// Rule: Use Liferay.Util.fetch when available so cookies + p_auth are attached.
		// Fallback: native fetch (outside Liferay).
		try {
			if (typeof Liferay !== 'undefined' && Liferay.Util && typeof Liferay.Util.fetch === 'function') {
				return Liferay.Util.fetch(url, options);
			}
		}
		catch (_e) {}

		const headers = new Headers(options.headers || {});
		const pAuth = getAuthToken();
		if (pAuth) {
			// Some deployments require explicit p_auth even when using fetch directly.
			// We do not append p_auth to Supabase requests by default; Supabase uses its own auth.
			headers.set('X-CSRF-Token', pAuth);
		}

		return fetch(url, {
			...options,
			credentials: options.credentials || 'include',
			headers,
		});
	};

	const loadScriptOnce = (() => {
		const loaded = new Map();
		return (src) => {
			if (loaded.has(src)) {
				return loaded.get(src);
			}

			const p = new Promise((resolve, reject) => {
				const existing = document.querySelector(`script[data-axet-src="${CSS.escape(src)}"]`);
				if (existing) {
					existing.addEventListener('load', resolve, {once: true});
					existing.addEventListener('error', reject, {once: true});
					return;
				}

				const s = document.createElement('script');
				s.src = src;
				s.async = true;
				s.dataset.axetSrc = src;
				s.onload = () => resolve();
				s.onerror = () => reject(new Error(`No se pudo cargar el script: ${src}`));
				document.head.appendChild(s);
			});

			loaded.set(src, p);
			return p;
		};
	})();

	const formatDateTime = (iso) => {
		if (!iso) return '';
		try {
			const d = new Date(iso);
			return new Intl.DateTimeFormat('es-ES', {dateStyle: 'medium', timeStyle: 'short'}).format(d);
		}
		catch (_e) {
			return iso;
		}
	};

	class FormularioSolicitudes extends HTMLElement {
		constructor() {
			super();

			this._state = {
				submitting: false,
				lastSubmitKey: null,
				lastSuccess: null,
				lastError: null,
				rows: [],
				loadingRows: false,
			};

			this._touched = {
				titulo: false,
				descripcion: false,
				categoria: false,
				prioridad: false,
				email: false,
			};

			this._supabase = null;
			this._clientReady = null;

			this._onInput = this._onInput.bind(this);
			this._onBlur = this._onBlur.bind(this);
			this._onSubmit = this._onSubmit.bind(this);
			this._onRetry = this._onRetry.bind(this);
		}

		connectedCallback() {
			this._renderShell();
			this._wire();
			this._init();
		}

		disconnectedCallback() {
			// nothing to cleanup (shadow DOM handlers attached to internal nodes)
		}

		async _init() {
			this._setBanner(null);

			this._clientReady = (async () => {
				await loadScriptOnce(SUPABASE_CDN);

				if (!window.supabase || !window.supabase.createClient) {
					throw new Error('Supabase CDN cargado pero createClient no está disponible.');
				}

				if (!SUPABASE_URL || SUPABASE_URL === 'SUPABASE_URL' || !SUPABASE_ANON_KEY || SUPABASE_ANON_KEY === 'SUPABASE_ANON_KEY') {
					throw new Error('Configura SUPABASE_URL y SUPABASE_ANON_KEY en assets/index.js.');
				}

				// supabase-js uses global fetch; we wrap it so if Liferay.Util.fetch exists it will be used.
				// This is mainly to follow workspace rules and ensure cookies/p_auth are attached if required in the environment.
				const fetchWrapper = async (input, init) => {
					const url = typeof input === 'string' ? input : input.url;
					return liferayFetch(url, init || {});
				};

				this._supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
					global: {fetch: fetchWrapper},
				});
			})();

			try {
				await this._clientReady;
				await this._refreshRows();
			}
			catch (e) {
				this._setBanner({type: 'error', message: e?.message || String(e), action: 'Reintentar', onAction: () => this._init()});
			}
		}

		_renderShell() {
			this.innerHTML = `
        <div class="axet">
          <header class="axet__header">
            <div>
              <h2 class="axet__title">Nueva solicitud</h2>
              <p class="axet__subtitle">Completa el formulario. Verás tus solicitudes al final.</p>
            </div>
          </header>

          <div class="axet__banner" data-banner hidden>
            <div class="axet__banner-content">
              <div class="axet__banner-text" data-banner-text></div>
              <div class="axet__banner-actions" data-banner-actions></div>
            </div>
          </div>

          <form class="axet__form" data-form novalidate>
            <div class="axet__grid">
              <div class="axet__field">
                <label class="axet__label" for="titulo">Título</label>
                <input class="axet__input" id="titulo" name="titulo" type="text" minlength="5" maxlength="60" placeholder="Ej: Error al acceder a mi cuenta" autocomplete="off" />
                <div class="axet__hint">Entre 5 y 60 caracteres.</div>
                <div class="axet__error" data-error-for="titulo" role="alert" aria-live="polite"></div>
              </div>

              <div class="axet__field axet__field--full">
                <label class="axet__label" for="descripcion">Descripción</label>
                <textarea class="axet__textarea" id="descripcion" name="descripcion" rows="5" minlength="20" maxlength="500" placeholder="Describe el problema o solicitud con el máximo detalle posible."></textarea>
                <div class="axet__hint">Entre 20 y 500 caracteres.</div>
                <div class="axet__error" data-error-for="descripcion" role="alert" aria-live="polite"></div>
              </div>

              <div class="axet__field">
                <label class="axet__label" for="categoria">Categoría</label>
                <select class="axet__select" id="categoria" name="categoria">
                  ${CATEGORIES.map((c) => `<option value="${escapeHTML(c.value)}">${escapeHTML(c.label)}</option>`).join('')}
                </select>
                <div class="axet__error" data-error-for="categoria" role="alert" aria-live="polite"></div>
              </div>

              <div class="axet__field">
                <label class="axet__label" for="prioridad">Prioridad</label>
                <select class="axet__select" id="prioridad" name="prioridad">
                  <option value="1">1 (baja)</option>
                  <option value="2">2</option>
                  <option value="3" selected>3 (media)</option>
                  <option value="4">4</option>
                  <option value="5">5 (alta)</option>
                </select>
                <div class="axet__error" data-error-for="prioridad" role="alert" aria-live="polite"></div>
              </div>

              <div class="axet__field axet__field--full">
                <label class="axet__label" for="email">Email</label>
                <input class="axet__input" id="email" name="email" type="email" placeholder="tu.email@empresa.com" autocomplete="email" />
                <div class="axet__hint">Se usará para filtrar “Mis solicitudes”.</div>
                <div class="axet__error" data-error-for="email" role="alert" aria-live="polite"></div>
              </div>
            </div>

            <div class="axet__actions">
              <button class="axet__button" type="submit" data-submit>
                <span data-submit-text>Enviar solicitud</span>
                <span class="axet__spinner" data-spinner hidden></span>
              </button>
              <div class="axet__form-note" data-form-note></div>
            </div>
          </form>

          <section class="axet__list">
            <div class="axet__list-header">
              <h3 class="axet__list-title">Mis solicitudes</h3>
              <div class="axet__list-meta" data-list-meta></div>
            </div>

            <div class="axet__list-body">
              <div class="axet__skeleton" data-skeleton hidden>
                <div class="axet__skeleton-line"></div>
                <div class="axet__skeleton-line"></div>
                <div class="axet__skeleton-line"></div>
              </div>

              <div class="axet__empty" data-empty hidden>
                Aún no hay solicitudes para este email.
              </div>

              <ul class="axet__items" data-items></ul>
            </div>
          </section>
        </div>
      `;
		}

		_wire() {
			this.$ = {
				form: this.querySelector('[data-form]'),
				submit: this.querySelector('[data-submit]'),
				submitText: this.querySelector('[data-submit-text]'),
				spinner: this.querySelector('[data-spinner]'),
				formNote: this.querySelector('[data-form-note]'),
				banner: this.querySelector('[data-banner]'),
				bannerText: this.querySelector('[data-banner-text]'),
				bannerActions: this.querySelector('[data-banner-actions]'),
				items: this.querySelector('[data-items]'),
				empty: this.querySelector('[data-empty]'),
				skeleton: this.querySelector('[data-skeleton]'),
				listMeta: this.querySelector('[data-list-meta]'),
				fields: {
					titulo: this.querySelector('#titulo'),
					descripcion: this.querySelector('#descripcion'),
					categoria: this.querySelector('#categoria'),
					prioridad: this.querySelector('#prioridad'),
					email: this.querySelector('#email'),
				},
				errors: {
					titulo: this.querySelector('[data-error-for="titulo"]'),
					descripcion: this.querySelector('[data-error-for="descripcion"]'),
					categoria: this.querySelector('[data-error-for="categoria"]'),
					prioridad: this.querySelector('[data-error-for="prioridad"]'),
					email: this.querySelector('[data-error-for="email"]'),
				},
			};

			this.$.form.addEventListener('input', this._onInput);
			this.$.form.addEventListener('change', this._onInput);
			this.$.form.addEventListener('blur', this._onBlur, true);
			this.$.form.addEventListener('submit', this._onSubmit);

			this._syncButtonState();
		}

		_onInput(e) {
			const name = e.target && e.target.name;
			if (!name) return;

			this._touched[name] = true;

			this._validateField(name, {showOnlyIfTouched: true});
			this._syncButtonState();

			if (name === 'email') {
				// throttle a bit to avoid querying on every keypress
				this._debouncedRefreshRows();
			}
		}

		_onBlur(e) {
			const name = e.target && e.target.name;
			if (!name) return;

			this._touched[name] = true;
			this._validateField(name, {showOnlyIfTouched: true});
		}

		_debouncedRefreshRows() {
			clearTimeout(this._refreshTimer);
			this._refreshTimer = setTimeout(() => {
				this._refreshRows().catch((_e) => {});
			}, 350);
		}

		_validateAll({showOnlyIfTouched = false} = {}) {
			const names = Object.keys(this.$.fields);
			const errors = {};
			for (const n of names) {
				const msg = this._getError(n);
				if (msg) errors[n] = msg;

				const shouldShow = !showOnlyIfTouched || this._touched[n];
				this._setFieldError(n, shouldShow ? msg : '');
			}
			return errors;
		}

		_validateField(name, {showOnlyIfTouched = false} = {}) {
			const msg = this._getError(name);

			const shouldShow = !showOnlyIfTouched || this._touched[name];
			this._setFieldError(name, shouldShow ? msg : '');

			return msg;
		}

		_getError(name) {
			const v = (this.$.fields[name]?.value || '').trim();

			switch (name) {
				case 'titulo': {
					if (!v) return 'El título es obligatorio.';
					if (v.length < 5) return 'El título debe tener al menos 5 caracteres.';
					if (v.length > 60) return 'El título no puede superar 60 caracteres.';
					return '';
				}
				case 'descripcion': {
					if (!v) return 'La descripción es obligatoria.';
					if (v.length < 20) return 'La descripción debe tener al menos 20 caracteres.';
					if (v.length > 500) return 'La descripción no puede superar 500 caracteres.';
					return '';
				}
				case 'categoria': {
					const values = new Set(CATEGORIES.map((c) => c.value));
					if (!v) return 'La categoría es obligatoria.';
					if (!values.has(v)) return 'Selecciona una categoría válida.';
					return '';
				}
				case 'prioridad': {
					const n = Number(v);
					if (!v) return 'La prioridad es obligatoria.';
					if (!Number.isInteger(n) || n < 1 || n > 5) return 'La prioridad debe estar entre 1 y 5.';
					return '';
				}
				case 'email': {
					if (!v) return 'El email es obligatorio.';
					if (v.length > 254) return 'El email es demasiado largo.';
					if (!EMAIL_REGEX.test(v)) return 'Introduce un email válido.';
					return '';
				}
				default:
					return '';
			}
		}

		_setFieldError(name, msg) {
			const el = this.$.errors[name];
			if (!el) return;

			el.textContent = msg || '';
			const field = this.$.fields[name];
			if (!field) return;

			// Estándar UX: estado visual de error solo cuando hay mensaje visible
			// (es decir: tras "tocar" el campo o tras intentar enviar).
			if (msg) {
				field.setAttribute('aria-invalid', 'true');
			}
			else {
				field.removeAttribute('aria-invalid');
			}
		}

		_syncButtonState() {
			// Button should be disabled while there are real errors,
			// even if we are not showing them yet (not touched).
			const errors = this._validateAll({showOnlyIfTouched: false});
			const hasErrors = Object.keys(errors).length > 0;

			const disabled = this._state.submitting || hasErrors;
			this.$.submit.disabled = disabled;
			this.$.formNote.textContent = hasErrors ? 'Revisa los campos antes de enviar.' : '';
		}

		_setSubmitting(submitting) {
			this._state.submitting = submitting;

			this.$.submit.disabled = submitting;
			this.$.submitText.textContent = submitting ? 'Enviando...' : 'Enviar solicitud';
			this.$.spinner.hidden = !submitting;

			if (submitting) {
				this.$.formNote.textContent = '';
			}

			// Keep button state consistent with errors
			if (!submitting) {
				this._syncButtonState();
			}
		}

		_setBanner(banner) {
			if (!banner) {
				this.$.banner.hidden = true;
				this.$.bannerText.textContent = '';
				this.$.bannerActions.innerHTML = '';
				this.$.banner.className = 'axet__banner';
				return;
			}

			this.$.banner.hidden = false;
			this.$.bannerText.textContent = banner.message || '';
			this.$.banner.className = `axet__banner axet__banner--${banner.type || 'info'}`;

			this.$.bannerActions.innerHTML = '';
			if (banner.action && typeof banner.onAction === 'function') {
				const btn = document.createElement('button');
				btn.type = 'button';
				btn.className = 'axet__banner-btn';
				btn.textContent = banner.action;
				btn.addEventListener('click', banner.onAction, {once: false});
				this.$.bannerActions.appendChild(btn);
			}
		}

		_getPayload() {
			return {
				titulo: this.$.fields.titulo.value.trim(),
				descripcion: this.$.fields.descripcion.value.trim(),
				categoria: this.$.fields.categoria.value,
				prioridad: Number(this.$.fields.prioridad.value),
				email: this.$.fields.email.value.trim().toLowerCase(),
			};
		}

		_computeSubmitKey(payload) {
			// Used to avoid duplicates on manual retry:
			// if user retries after a network error, we reuse same idempotency key.
			return `${payload.email}::${payload.titulo}::${payload.categoria}::${payload.prioridad}::${payload.descripcion}`;
		}

		async _onSubmit(e) {
			e.preventDefault();

			if (this._state.submitting) return;

			this._setBanner(null);

			// On submit, mark all as touched so the user sees every error.
			for (const k of Object.keys(this._touched)) {
				this._touched[k] = true;
			}

			const errors = this._validateAll({showOnlyIfTouched: true});
			this._syncButtonState();
			if (Object.keys(errors).length > 0) {
				this._setBanner({type: 'error', message: 'Hay errores en el formulario. Corrígelos para continuar.'});
				return;
			}

			let payload = this._getPayload();
			const submitKey = this._computeSubmitKey(payload);

			// If there was a previous failure with same payload, keep the same submit key / client_request_id.
			if (!this._state.lastSubmitKey || this._state.lastSubmitKey !== submitKey) {
				this._state.lastSubmitKey = submitKey;
				this._state.clientRequestId = uuidv4();
			}

			const row = {
				...payload,
				client_request_id: this._state.clientRequestId,
			};

			try {
				this._setSubmitting(true);
				await this._clientReady;

				// UPSERT with unique client_request_id prevents duplicates across retries.
				const {data, error} = await this._supabase
					.from(SUPABASE_TABLE)
					.upsert(row, {onConflict: 'client_request_id'})
					.select()
					.single();

				if (error) {
					throw error;
				}

				this._state.lastSuccess = data;
				this._state.lastError = null;

				this._setBanner({type: 'success', message: 'Solicitud enviada correctamente.'});

				// Reset form but keep email for convenience (and to keep “Mis solicitudes” filter).
				const keepEmail = this.$.fields.email.value.trim();
				this.$.form.reset();
				this.$.fields.email.value = keepEmail;

				// Reset touched state + clear errors and UI state
				for (const k of Object.keys(this._touched)) {
					this._touched[k] = false;
				}
				for (const k of Object.keys(this.$.errors)) {
					this._setFieldError(k, '');
				}

				// New idempotency key for next submission
				this._state.lastSubmitKey = null;
				this._state.clientRequestId = null;

				await this._refreshRows();
			}
			catch (err) {
				this._state.lastError = err;

				const message =
					(err && err.message) ||
					'Error al enviar. Revisa tu conexión y permisos (RLS) en Supabase.';

				// Manual retry. Keeps same client_request_id => no duplicates.
				this._setBanner({type: 'error', message, action: 'Reintentar', onAction: this._onRetry});
			}
			finally {
				this._setSubmitting(false);
			}
		}

		_onRetry() {
			// Re-dispatch submit programmatically
			this.$.form.requestSubmit();
		}

		async _refreshRows() {
			const email = this.$?.fields?.email?.value?.trim()?.toLowerCase();
			this._state.loadingRows = true;
			this._renderListMeta();

			this.$.skeleton.hidden = false;
			this.$.empty.hidden = true;
			this.$.items.innerHTML = '';

			try {
				await this._clientReady;

				if (!email || !EMAIL_REGEX.test(email)) {
					this._state.rows = [];
					this.$.skeleton.hidden = true;
					this.$.empty.hidden = false;
					this._renderListMeta();
					return;
				}

				const {data, error} = await this._supabase
					.from(SUPABASE_TABLE)
					.select('id, created_at, titulo, descripcion, categoria, prioridad, email')
					.eq('email', email)
					.order('created_at', {ascending: false});

				if (error) {
					throw error;
				}

				this._state.rows = Array.isArray(data) ? data : [];
				this._renderRows();
			}
			catch (err) {
				this._state.rows = [];
				this.$.items.innerHTML = '';
				this.$.empty.hidden = false;
				this._setBanner({
					type: 'error',
					message: (err && err.message) || 'No se pudo cargar “Mis solicitudes”.',
					action: 'Reintentar',
					onAction: () => this._refreshRows(),
				});
			}
			finally {
				this._state.loadingRows = false;
				this.$.skeleton.hidden = true;
				this._renderListMeta();
			}
		}

		_renderListMeta() {
			const email = this.$?.fields?.email?.value?.trim();
			if (this._state.loadingRows) {
				this.$.listMeta.textContent = 'Cargando...';
				return;
			}

			if (!email) {
				this.$.listMeta.textContent = 'Introduce tu email para ver tus solicitudes.';
				return;
			}

			this.$.listMeta.textContent = `${this._state.rows.length} resultado(s) para ${email}`;
		}

		_renderRows() {
			const rows = this._state.rows || [];

			this.$.items.innerHTML = rows
				.map((r) => {
					const catLabel = CATEGORIES.find((c) => c.value === r.categoria)?.label || r.categoria;

					return `
            <li class="axet__item">
              <div class="axet__item-top">
                <div class="axet__item-title">${escapeHTML(r.titulo || '')}</div>
                <div class="axet__pill axet__pill--p${Number(r.prioridad) || 3}">P${Number(r.prioridad) || 3}</div>
              </div>
              <div class="axet__item-desc">${escapeHTML(r.descripcion || '')}</div>
              <div class="axet__item-meta">
                <span class="axet__meta">${escapeHTML(catLabel)}</span>
                <span class="axet__dot">•</span>
                <span class="axet__meta">${escapeHTML(formatDateTime(r.created_at))}</span>
              </div>
            </li>
          `;
				})
				.join('');

			this.$.empty.hidden = rows.length > 0;
		}
	}

	customElements.define('formulario-solicitudes', FormularioSolicitudes);
})();
