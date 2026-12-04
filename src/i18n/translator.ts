export interface LanguageOption {
  code: string;
  label: string;
  short: string;
}

export const LANGUAGES: LanguageOption[] = [
  { code: 'off', label: 'Original (Off)', short: 'ORIG' },
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'hi', label: 'हिन्दी (Hindi)', short: 'HI' },
  { code: 'es', label: 'Español (Spanish)', short: 'ES' },
  { code: 'fr', label: 'Français (French)', short: 'FR' },
  { code: 'de', label: 'Deutsch (German)', short: 'DE' },
  { code: 'ta', label: 'தமிழ் (Tamil)', short: 'TA' },
  { code: 'te', label: 'తెలుగు (Telugu)', short: 'TE' },
  { code: 'ja', label: '日本語 (Japanese)', short: 'JA' },
  { code: 'zh-CN', label: '中文 (Chinese)', short: 'ZH' },
];

export function getLanguageShort(code: string | undefined): string {
  return LANGUAGES.find((l) => l.code === code)?.short ?? 'ORIG';
}

// Instant offline phrase & starter-board fallback dictionary
const OFFLINE_PHRASES: Record<string, Record<string, string>> = {
  'Biometric Login + OAuth2\n• FaceID fallback\n• Offline token cache': {
    hi: 'बायोमेट्रिक लॉगिन + OAuth2\n• FaceID बैकअप\n• ऑफ़लाइन टोकन कैश',
    es: 'Inicio biométrico + OAuth2\n• Respaldo FaceID\n• Caché de token sin conexión',
    fr: 'Connexion biométrique + OAuth2\n• Secours FaceID\n• Cache de jeton hors ligne',
    de: 'Biometrischer Login + OAuth2\n• FaceID-Fallback\n• Offline-Token-Cache',
    ta: 'பயோமெட்ரிக் உள்நுழைவு + OAuth2\n• FaceID மாற்று\n• ஆஃப்லைன் டோக்கன் கேச்',
    te: 'బయోమెట్రిక్ లాగిన్ + OAuth2\n• FaceID బ్యాకప్\n• ఆఫ్‌లైన్ టోకెన్ క్యాష్',
    ja: '生体認証ログイン + OAuth2\n• FaceID フォールバック\n• オフライントークンキャッシュ',
    'zh-CN': '生物识别登录 + OAuth2\n• FaceID 备用\n• 离线令牌缓存',
  },
  'Offline Queue\n• Sync on reconnect\n• Zero data loss': {
    hi: 'ऑफ़लाइन कतार\n• पुनः जुड़ने पर सिंक\n• शून्य डेटा हानि',
    es: 'Cola sin conexión\n• Sincronizar al reconectar\n• Cero pérdida de datos',
    fr: 'File hors ligne\n• Synchro à la reconnexion\n• Zéro perte de données',
    de: 'Offline-Warteschlange\n• Sync bei Wiederverbindung\n• Kein Datenverlust',
    ta: 'ஆஃப்லைன் வரிசை\n• இணைந்ததும் ஒத்திசைவு\n• தரவு இழப்பு இல்லை',
    te: 'ఆఫ్‌లైన్ క్యూ\n• రీకనెక్ట్ అయినప్పుడు సింక్\n• డేటా నష్టం సున్నా',
    ja: 'オフラインキュー\n• 再接続時に同期\n• データ損失ゼロ',
    'zh-CN': '离线队列\n• 重连后自动同步\n• 零数据丢失',
  },
  'Mobile App Architecture — Auth & Onboarding': {
    hi: 'मोबाइल ऐप आर्किटेक्चर — प्रमाणीकरण और ऑनबोर्डिंग',
    es: 'Arquitectura de App Móvil — Autenticación e Inicio',
    fr: 'Architecture App Mobile — Auth & Intégration',
    de: 'Mobile-App-Architektur — Auth & Onboarding',
    ta: 'மொபைல் செயலி கட்டமைப்பு — அங்கீகாரம் & தொடக்கம்',
    te: 'మొబైల్ యాప్ ఆర్కిటెక్చర్ — ఆథ్ & ఆన్‌బోర్డింగ్',
    ja: 'モバイルアプリ構成 — 認証とオンボーディング',
    'zh-CN': '移动应用架构 — 认证与引导',
  },
  'Design System & Navigation': {
    hi: 'डिज़ाइन सिस्टम और नेविगेशन',
    es: 'Sistema de Diseño y Navegación',
    fr: 'Système de Design & Navigation',
    de: 'Design-System & Navigation',
    ta: 'வடிவமைப்பு அமைப்பு & வழிசெலுத்தல்',
    te: 'డిజైన్ సిస్టమ్ & నావిగేషన్',
    ja: 'デザインシステムとナビゲーション',
    'zh-CN': '设计系统与导航',
  },
  'Home Feed Screen\n60 FPS Scroll': {
    hi: 'होम फ़ीड स्क्रीन\n60 FPS स्क्रॉल',
    es: 'Pantalla Principal\nDesplazamiento 60 FPS',
    fr: 'Écran Accueil\nDéfilement 60 FPS',
    de: 'Start-Feed-Ansicht\n60 FPS Scrollen',
    ta: 'முகப்பு திரை\n60 FPS ஸ்க்ரோல்',
    te: 'హోమ్ ఫీడ్ స్క్రీన్\n60 FPS స్క్రోల్',
    ja: 'ホームフィード画面\n60 FPS スクロール',
    'zh-CN': '首页信息流界面\n60 FPS 流畅滚动',
  },
  'CRDT\nSync': {
    hi: 'CRDT\nसिंक',
    es: 'Sincronía\nCRDT',
    fr: 'Synchro\nCRDT',
    de: 'CRDT\nSync',
    ta: 'CRDT\nஒத்திசைவு',
    te: 'CRDT\nసింక్',
    ja: 'CRDT\n同期',
    'zh-CN': 'CRDT\n同步',
  },
  'New Idea': {
    hi: 'नया विचार',
    es: 'Nueva Idea',
    fr: 'Nouvelle Idée',
    de: 'Neue Idee',
    ta: 'புதிய யோசனை',
    te: 'కొత్త ఆలోచన',
    ja: '新しいアイデア',
    'zh-CN': '新想法',
  },
  'Layout Box': {
    hi: 'लेआउट बॉक्स',
    es: 'Caja de Diseño',
    fr: 'Cadre de Mise en Page',
    de: 'Layout-Rahmen',
    ta: 'வடிவமைப்புப் பெட்டி',
    te: 'లేఅవుట్ బాక్స్',
    ja: 'レイアウトボックス',
    'zh-CN': '布局框',
  },
  Component: {
    hi: 'घटक',
    es: 'Componente',
    fr: 'Composant',
    de: 'Komponente',
    ta: 'கூறு',
    te: 'కాంపోనెంట్',
    ja: 'コンポーネント',
    'zh-CN': '组件',
  },
  Heading: {
    hi: 'शीर्षक',
    es: 'Título',
    fr: 'Titre',
    de: 'Überschrift',
    ta: 'தலைப்பு',
    te: 'శీర్షిక',
    ja: '見出し',
    'zh-CN': '标题',
  },
};

const STORAGE_KEY = 'pulsecanvas_translations_v1';

class TranslationManager {
  private cache = new Map<string, string>();
  private inFlight = new Set<string>();
  private failedAt = new Map<string, number>();
  private listeners = new Set<() => void>();

  constructor() {
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const entries = JSON.parse(raw) as Record<string, string>;
          for (const [k, v] of Object.entries(entries)) {
            this.cache.set(k, v);
          }
        }
      } catch {
        // ignore storage parse error
      }
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private persist(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const obj: Record<string, string> = {};
      let count = 0;
      for (const [k, v] of this.cache.entries()) {
        obj[k] = v;
        if (++count >= 1000) break;
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota
    }
  }

  private lookupOffline(text: string, targetLang: string): string | null {
    const exact = OFFLINE_PHRASES[text]?.[targetLang];
    if (exact) return exact;

    // Also try line-by-line lookup for multi-line edited notes
    if (text.includes('\n')) {
      const lines = text.split('\n');
      let anyHit = false;
      const mapped = lines.map((line) => {
        const hit = OFFLINE_PHRASES[line]?.[targetLang];
        if (hit) {
          anyHit = true;
          return hit;
        }
        return line;
      });
      if (anyHit) return mapped.join('\n');
    }

    return null;
  }

  getDisplayText(
    originalText: string,
    targetLang: string,
    allowNetwork = true
  ): { text: string; translated: boolean } {
    const trimmed = originalText.trim();
    if (!trimmed || !targetLang || targetLang === 'off') {
      return { text: originalText, translated: false };
    }

    // Skip stress-test generated labels to avoid flooding network on 500 items
    if (/^Item #\d+/.test(trimmed)) {
      return { text: originalText, translated: false };
    }

    const key = `${targetLang}::${trimmed}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return {
        text: cached,
        translated: cached.trim().toLowerCase() !== trimmed.toLowerCase(),
      };
    }

    const offlineHit = this.lookupOffline(trimmed, targetLang);
    if (!allowNetwork) {
      return offlineHit
        ? { text: offlineHit, translated: true }
        : { text: originalText, translated: false };
    }

    const lastFail = this.failedAt.get(key);
    const canRetry = !lastFail || Date.now() - lastFail > 15000;

    if (!this.inFlight.has(key) && canRetry && typeof fetch === 'function') {
      this.inFlight.add(key);
      void this.fetchTranslation(key, trimmed, targetLang);
    }

    return offlineHit
      ? { text: offlineHit, translated: true }
      : { text: originalText, translated: false };
  }

  private async fetchTranslation(
    key: string,
    text: string,
    targetLang: string
  ): Promise<void> {
    try {
      const resp = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, tl: targetLang }),
      });
      if (!resp.ok) {
        this.failedAt.set(key, Date.now());
        return;
      }
      const data = (await resp.json()) as {
        translated?: string | null;
        offline?: boolean;
      };
      if (data.translated) {
        this.cache.set(key, data.translated);
        this.persist();
        this.emit();
      } else if (data.offline) {
        this.failedAt.set(key, Date.now());
      }
    } catch {
      this.failedAt.set(key, Date.now());
    } finally {
      this.inFlight.delete(key);
    }
  }
}

export const translator = new TranslationManager();
