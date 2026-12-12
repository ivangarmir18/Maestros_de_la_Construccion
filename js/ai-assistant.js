/**
 * ASISTENTE VIRTUAL INTELIGENTE CON GOOGLE GEMINI
 * Maestros de la Construcción - Valencia
 * Trato Directo de Oficial a Propietario | Tel/WhatsApp: 722 851 328
 * Límite claro: 10 consultas diarias por usuario + control anti-spam en servidor
 */

class ConstructionAIAssistant {
  constructor() {
    this.isOpen = false;
    this.isSending = false;
    this.chatHistory = [];
    this.maxDailyMessages = 10;
    this.dayWindowMs = 24 * 60 * 60 * 1000;
    this.storageKey = 'mc_ai_quota_v1';
    this.lastSentAt = 0;
    this.minIntervalMs = 3000;

    this.quota = this.loadQuota();
    this.init();
  }

  loadQuota() {
    const now = Date.now();
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          typeof parsed.used === 'number' &&
          typeof parsed.windowStart === 'number' &&
          now - parsed.windowStart < this.dayWindowMs
        ) {
          return {
            used: Math.min(this.maxDailyMessages, Math.max(0, parsed.used)),
            windowStart: parsed.windowStart
          };
        }
      }
    } catch (_) {}
    return { used: 0, windowStart: now };
  }

  saveQuota() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.quota));
    } catch (_) {}
  }

  getRemaining() {
    const now = Date.now();
    if (now - this.quota.windowStart >= this.dayWindowMs) {
      this.quota = { used: 0, windowStart: now };
      this.saveQuota();
    }
    return Math.max(0, this.maxDailyMessages - this.quota.used);
  }

  syncQuotaFromServer(remaining, limit) {
    if (typeof limit === 'number' && limit > 0) {
      this.maxDailyMessages = limit;
    }
    if (typeof remaining === 'number') {
      const used = Math.max(0, this.maxDailyMessages - Math.max(0, remaining));
      if (used >= this.quota.used) {
        this.quota.used = used;
        this.saveQuota();
      }
    }
    this.updateQuotaUI();
  }

  init() {
    this.createWidgetDOM();
    this.bindEvents();
    this.updateQuotaUI();
  }

  createWidgetDOM() {
    if (document.getElementById('ai-assistant-root')) return;

    const wrapper = document.createElement('div');
    wrapper.id = 'ai-assistant-root';
    wrapper.innerHTML = `
      <!-- Botón Flotante Disparador -->
      <button id="ai-chat-toggle" class="fixed bottom-5 right-5 sm:bottom-6 sm:right-6 z-40 flex items-center gap-2.5 bg-stone-900 hover:bg-stone-800 dark:bg-amber-600 dark:hover:bg-amber-500 text-white font-bold px-4 py-3 rounded-lg shadow-xl border border-stone-700 dark:border-amber-400 transition-all duration-200 transform hover:-translate-y-0.5 active:translate-y-0" aria-label="Abrir asistente técnico">
        <span class="relative flex h-2.5 w-2.5">
          <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
          <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500"></span>
        </span>
        <svg class="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"></path>
        </svg>
        <span class="text-xs tracking-wider uppercase font-mono-tech hidden sm:inline">Atención al Cliente Virtual</span>
      </button>

      <!-- Modal de Chat Arquitectónico & Responsivo -->
      <div id="ai-chat-modal" class="fixed inset-x-2 bottom-3 top-14 sm:inset-auto sm:bottom-20 sm:right-6 sm:w-[420px] sm:h-[600px] sm:max-h-[85vh] bg-white dark:bg-[#181a20] border-2 border-stone-300 dark:border-stone-700 rounded-lg shadow-2xl z-50 flex flex-col hidden overflow-hidden transition-all duration-200">
        
        <!-- Header Técnico Limpio -->
        <div class="bg-stone-100 dark:bg-[#111317] p-3.5 px-4 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between flex-shrink-0">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded bg-amber-600 text-white flex items-center justify-center font-black text-xs font-heading">
              MC
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h4 class="font-bold text-stone-900 dark:text-white text-xs uppercase tracking-wider font-mono-tech">
                  Atención al Cliente
                </h4>
                <span class="inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-100 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded font-mono-tech">
                  <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                  En Línea
                </span>
              </div>
              <p class="text-[11px] text-stone-500 dark:text-stone-400">Asesor Virtual de Reformas en Valencia</p>
            </div>
          </div>
          <button id="ai-chat-close" class="p-1.5 text-stone-500 hover:text-stone-900 dark:hover:text-white rounded" aria-label="Cerrar chat">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <!-- Barra de Cuota Diaria Clara -->
        <div id="ai-quota-bar" class="px-4 py-1.5 bg-stone-200/70 dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between text-[11px] font-mono-tech text-stone-600 dark:text-stone-400 flex-shrink-0">
          <span>Consultas disponibles hoy:</span>
          <span id="ai-quota-counter" class="font-bold text-amber-700 dark:text-amber-400">10 / 10</span>
        </div>

        <!-- Mensajes del Chat con Scroll Suave -->
        <div id="ai-chat-messages" class="flex-1 p-4 overflow-y-auto space-y-3.5 text-sm bg-stone-50/50 dark:bg-[#15171d]">
          <div class="p-3.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-200 shadow-sm leading-relaxed text-xs sm:text-sm">
            Hola. Bienvenido a <strong>Maestros de la Construcción</strong> en Valencia.
            <br><br>Soy tu asesor virtual. Puedes hacerme hasta <strong>10 consultas diarias</strong> sobre reformas de baños, pladur con iluminación LED, alisado de gotelé, cocinas o plazos de obra. ¿Qué tienes en mente reformar?
          </div>
        </div>

        <!-- Sugerencias Rápidas -->
        <div id="ai-quick-chips" class="p-2.5 px-3 bg-stone-100 dark:bg-[#111317] border-t border-stone-200 dark:border-stone-800 flex gap-2 overflow-x-auto text-xs whitespace-nowrap scrollbar-none flex-shrink-0">
          <button type="button" class="quick-chip bg-white dark:bg-stone-800 hover:bg-amber-50 dark:hover:bg-stone-700 border border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200 px-3 py-1.5 rounded font-medium transition active:scale-95">Reforma de Baño</button>
          <button type="button" class="quick-chip bg-white dark:bg-stone-800 hover:bg-amber-50 dark:hover:bg-stone-700 border border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200 px-3 py-1.5 rounded font-medium transition active:scale-95">Pladur & Fosas LED</button>
          <button type="button" class="quick-chip bg-white dark:bg-stone-800 hover:bg-amber-50 dark:hover:bg-stone-700 border border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200 px-3 py-1.5 rounded font-medium transition active:scale-95">Tarifas Base</button>
          <button type="button" class="quick-chip bg-white dark:bg-stone-800 hover:bg-amber-50 dark:hover:bg-stone-700 border border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200 px-3 py-1.5 rounded font-medium transition active:scale-95">Zonas en Valencia</button>
          <button type="button" class="quick-chip bg-white dark:bg-stone-800 hover:bg-amber-50 dark:hover:bg-stone-700 border border-stone-300 dark:border-stone-700 text-stone-800 dark:text-stone-200 px-3 py-1.5 rounded font-medium transition active:scale-95">Visita Gratuita</button>
        </div>

        <!-- Formulario de Entrada Anclado -->
        <form id="ai-chat-form" class="p-3 bg-white dark:bg-[#181a20] border-t border-stone-200 dark:border-stone-800 flex items-center gap-2 flex-shrink-0">
          <input type="text" id="ai-user-input" maxlength="500" placeholder="Pregunta sobre tu reforma o pide presupuesto..." class="flex-1 bg-stone-100 dark:bg-stone-900 border border-stone-300 dark:border-stone-700 text-stone-900 dark:text-white text-xs sm:text-sm rounded-md px-3.5 py-2.5 focus:outline-none focus:border-amber-600 disabled:opacity-60 disabled:cursor-not-allowed">
          <button type="submit" id="ai-submit-btn" class="bg-amber-600 hover:bg-amber-500 text-white p-2.5 rounded-md transition flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed" aria-label="Enviar consulta">
            <svg class="w-4 h-4 transform rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"></path></svg>
          </button>
        </form>
      </div>
    `;

    document.body.appendChild(wrapper);
  }

  updateQuotaUI() {
    const remaining = this.getRemaining();
    const counter = document.getElementById('ai-quota-counter');
    const input = document.getElementById('ai-user-input');
    const submitBtn = document.getElementById('ai-submit-btn');
    const chipsContainer = document.getElementById('ai-quick-chips');

    if (counter) {
      counter.textContent = `${remaining} / ${this.maxDailyMessages}`;
      if (remaining === 0) {
        counter.className = 'font-bold text-red-600 dark:text-red-400';
      } else if (remaining <= 3) {
        counter.className = 'font-bold text-amber-600 dark:text-amber-400';
      } else {
        counter.className = 'font-bold text-amber-700 dark:text-amber-400';
      }
    }

    const exhausted = remaining === 0;
    if (input) {
      input.disabled = exhausted || this.isSending;
      if (exhausted) {
        input.placeholder = 'Límite diario alcanzado. Escríbenos por WhatsApp al 722 851 328';
      } else {
        input.placeholder = 'Pregunta sobre tu reforma o pide presupuesto...';
      }
    }
    if (submitBtn) {
      submitBtn.disabled = exhausted || this.isSending;
    }
    if (chipsContainer) {
      chipsContainer.querySelectorAll('.quick-chip').forEach(btn => {
        btn.disabled = exhausted || this.isSending;
        btn.classList.toggle('opacity-50', exhausted || this.isSending);
        btn.classList.toggle('pointer-events-none', exhausted || this.isSending);
      });
    }
  }

  bindEvents() {
    const toggleBtn = document.getElementById('ai-chat-toggle');
    const modal = document.getElementById('ai-chat-modal');
    const closeBtn = document.getElementById('ai-chat-close');
    const form = document.getElementById('ai-chat-form');
    const input = document.getElementById('ai-user-input');

    const toggleChat = () => {
      this.isOpen = !this.isOpen;
      if (this.isOpen) {
        modal.classList.remove('hidden');
        this.updateQuotaUI();
        if (this.getRemaining() > 0) {
          input?.focus();
        }
      } else {
        modal.classList.add('hidden');
      }
    };

    toggleBtn?.addEventListener('click', toggleChat);
    closeBtn?.addEventListener('click', () => {
      this.isOpen = false;
      modal.classList.add('hidden');
    });

    document.querySelectorAll('.quick-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const query = btn.textContent.trim();
        this.handleUserMessage(query);
      });
    });

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      this.handleUserMessage(text);
    });
  }

  addUserMessage(text) {
    const box = document.getElementById('ai-chat-messages');
    const div = document.createElement('div');
    div.className = 'p-3 rounded-lg ml-auto max-w-[85%] text-xs sm:text-sm bg-amber-600 text-white font-medium shadow-sm';
    div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  addBotMessage(html) {
    const box = document.getElementById('ai-chat-messages');
    const div = document.createElement('div');
    div.className = 'p-3.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-200 shadow-sm leading-relaxed max-w-[92%] text-xs sm:text-sm';
    div.innerHTML = html;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  showTypingIndicator() {
    const box = document.getElementById('ai-chat-messages');
    const div = document.createElement('div');
    div.id = 'typing-indicator';
    div.className = 'p-2.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-stone-400 text-xs flex items-center gap-1.5 w-16';
    div.innerHTML = `
      <span class="w-1.5 h-1.5 rounded-full bg-amber-600 animate-bounce"></span>
      <span class="w-1.5 h-1.5 rounded-full bg-amber-600 animate-bounce [animation-delay:0.2s]"></span>
      <span class="w-1.5 h-1.5 rounded-full bg-amber-600 animate-bounce [animation-delay:0.4s]"></span>
    `;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  removeTypingIndicator() {
    document.getElementById('typing-indicator')?.remove();
  }

  escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  formatMarkdown(rawText) {
    if (!rawText) return '';
    const safe = this.escapeHtml(rawText);
    return safe
      .replace(/\n\n/g, '<br><br>')
      .replace(/\n/g, '<br>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  }

  showLimitReachedMessage(lastText) {
    const waText = lastText
      ? 'Hola, he agotado las consultas del chat virtual y quiero consultar sobre: ' + lastText
      : 'Hola, me gustaría consultar una duda sobre una reforma.';
    this.addBotMessage(`
      Has alcanzado el límite de <strong>${this.maxDailyMessages} consultas diarias</strong> en el asistente virtual.
      <br><br>
      Para seguir valorando tu obra o pedir una visita técnica gratuita en Valencia, escríbenos directamente por WhatsApp:
      <br><br>
      <a href="https://wa.me/34722851328?text=${encodeURIComponent(waText)}" target="_blank" rel="noopener noreferrer" class="btn-cta-construction py-2 px-3 text-xs inline-block font-bold uppercase tracking-wider rounded">
        WhatsApp Directo: 722 851 328
      </a>
    `);
  }

  async handleUserMessage(text) {
    if (this.isSending) return;

    // Comprobar límite diario antes de enviar
    if (this.getRemaining() <= 0) {
      this.updateQuotaUI();
      this.showLimitReachedMessage(text);
      return;
    }

    // Antispam local: mínimo 3 segundos entre envíos
    const now = Date.now();
    if (this.lastSentAt && now - this.lastSentAt < this.minIntervalMs) {
      const waitSec = Math.ceil((this.minIntervalMs - (now - this.lastSentAt)) / 1000);
      this.addBotMessage(`Por favor, espera <strong>${waitSec} segundos</strong> antes de enviar otro mensaje.`);
      return;
    }

    this.isSending = true;
    this.lastSentAt = now;
    this.updateQuotaUI();

    this.addUserMessage(text);
    this.showTypingIndicator();

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text.slice(0, 500), history: this.chatHistory })
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 429 || data.rateLimited) {
        this.removeTypingIndicator();
        this.syncQuotaFromServer(data.remaining, data.limit);

        if (data.reason === 'daily_limit') {
          this.showLimitReachedMessage(text);
        } else {
          this.addBotMessage(this.formatMarkdown(data.message || 'Has enviado varios mensajes muy seguidos. Espera unos segundos e inténtalo de nuevo.'));
        }
        return;
      }

      if (res.ok && data.success && data.reply) {
        this.removeTypingIndicator();
        this.chatHistory.push({ role: 'user', text });
        this.chatHistory.push({ role: 'model', text: data.reply });
        this.addBotMessage(this.formatMarkdown(data.reply));

        if (typeof data.remaining === 'number') {
          this.syncQuotaFromServer(data.remaining, data.limit);
        } else {
          this.quota.used = Math.min(this.maxDailyMessages, this.quota.used + 1);
          this.saveQuota();
          this.updateQuotaUI();
        }
        return;
      }

      if (typeof data.remaining === 'number') {
        this.syncQuotaFromServer(data.remaining, data.limit);
      }
    } catch (e) {
      console.warn('Conexión con /api/chat no disponible:', e.message);
    } finally {
      this.isSending = false;
      this.updateQuotaUI();
    }

    // Fallback si el backend no responde o hay error temporal
    this.removeTypingIndicator();
    this.addBotMessage(`
      Disculpa, en este momento el canal de asesoría automática está ocupado.
      <br><br>
      Para atenderte de inmediato y valorar tu proyecto sin esperas, habla directamente con un oficial por WhatsApp:
      <br><br>
      <a href="https://wa.me/34722851328?text=${encodeURIComponent('Hola, me gustaría consultar una duda sobre una reforma: ' + text)}" target="_blank" rel="noopener noreferrer" class="btn-cta-construction py-2 px-3 text-xs inline-block font-bold uppercase tracking-wider rounded">
        WhatsApp Directo: 722 851 328
      </a>
    `);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.maestroAIAssistant = new ConstructionAIAssistant();
});
