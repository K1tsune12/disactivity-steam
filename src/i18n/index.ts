import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import enUS from './locales/en-US.json';
import esES from './locales/es-ES.json';
import ptBR from './locales/pt-BR.json';
import zhCN from './locales/zh-CN.json';
import zhTW from './locales/zh-TW.json';
import { IS_LINUX } from '@/linux/platform';
import { LINUX_TEXTS } from '@/linux/texts';

const resources = {
  'en-US': { translation: enUS },
  'es-ES': { translation: esES },
  'pt-BR': { translation: ptBR },
  'zh-CN': { translation: zhCN },
  'zh-TW': { translation: zhTW },
  // Fallback mappings for base language codes
  'en': { translation: enUS },
  'es': { translation: esES },
  'pt': { translation: ptBR },
};

/** Chinese comes from the system with a region (zh-HK) or a script (zh-Hant-MO): Taiwan,
 *  Hong Kong and Macau read Traditional, everything else Simplified. */
const resolveChinese = (language: string) => {
  if (!/^zh\b/i.test(language)) return language;
  if (/-hans\b/i.test(language)) return 'zh-CN';
  return /-(hant|tw|hk|mo)\b/i.test(language) ? 'zh-TW' : 'zh-CN';
};

// Before init, which already picks the first language. The page language also decides
// which Chinese font Windows uses.
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language;
});

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en-US',
    supportedLngs: ['en-US', 'es-ES', 'pt-BR', 'zh-CN', 'zh-TW', 'en', 'es', 'pt'],
    interpolation: {
      escapeValue: false, // React already escapes values
    },
    detection: {
      // A language picked in Settings wins over the system language
      order: ['localStorage', 'navigator', 'htmlTag'],
      lookupLocalStorage: 'disactivityLanguage',
      caches: [],
      convertDetectedLanguage: resolveChinese,
    },
  }).catch(console.error);

if (IS_LINUX) {
  for (const [language, texts] of Object.entries(LINUX_TEXTS)) {
    for (const name of [language, language.split('-')[0]]) {
      if (name in resources) i18n.addResourceBundle(name, 'translation', texts, true, true);
    }
  }
}

export default i18n;
