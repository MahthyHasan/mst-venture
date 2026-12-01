'use client';

import { setFormatLocale } from '@mst/ui';
import { useStored } from '@mst/ui';
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react';

export type Locale = 'en' | 'ar';

/** Right-to-left languages mirror the layout (the shared classes use start/end). */
const DIRECTION: Record<Locale, 'ltr' | 'rtl'> = { en: 'ltr', ar: 'rtl' };

/**
 * Arabic wording for the text the shell and the cart use, keyed by the English
 * text. A missing entry shows the English, so a screen can be translated one
 * piece at a time. NOTE: the Arabic has not been reviewed by a native speaker
 * (task B-07); product and category names come from the server in both
 * languages.
 */
const ar: Record<string, string> = {
  // Header
  'Cash on delivery in Sri Lanka and Qatar. Prices and stock are set by the local team.':
    'الدفع عند الاستلام في سريلانكا وقطر. الأسعار والمخزون يحددها الفريق المحلي.',
  Home: 'الرئيسية',
  Shop: 'المتجر',
  About: 'من نحن',
  Blog: 'المدونة',
  FAQ: 'الأسئلة الشائعة',
  Contact: 'اتصل بنا',
  'Search for the items': 'ابحث عن المنتجات',
  'Search for items': 'ابحث عن المنتجات',
  Account: 'الحساب',
  'Sign in / Sign up': 'تسجيل الدخول / إنشاء حساب',
  'Sign in': 'تسجيل الدخول',
  Cart: 'السلة',
  item: 'منتج',
  items: 'منتجات',
  'Explore All Categories': 'تصفح كل الفئات',
  'Deliver to': 'التوصيل إلى',
  'Choose destination': 'اختر وجهة التوصيل',
  Wishlist: 'المفضلة',
  Compare: 'المقارنة',
  // Footer
  Menu: 'القائمة',
  Help: 'المساعدة',
  'About us': 'من نحن',
  'Questions and answers': 'الأسئلة والأجوبة',
  'Returns and refunds': 'الإرجاع والاسترداد',
  'Privacy policy': 'سياسة الخصوصية',
  'Terms of use': 'شروط الاستخدام',
  'My account': 'حسابي',
  'My orders': 'طلباتي',
  'Change destination': 'تغيير وجهة التوصيل',
  'Delivering in Sri Lanka and Qatar': 'نوصّل في سريلانكا وقطر',
  '© 2026 MST Venture. All rights reserved.':
    '© 2026 إم إس تي فنتشر. جميع الحقوق محفوظة.',
  'From our trusted local stores to your family’s door, delivering quality with convenience.':
    'من متاجرنا المحلية الموثوقة إلى باب بيتك، جودة وراحة في كل توصيلة.',
  'Sri Lanka': 'سريلانكا',
  Qatar: 'قطر',
  Language: 'اللغة',
  // Cart and totals
  'Your cart': 'سلتك',
  'Your cart is empty': 'سلتك فارغة',
  'Add something from the shop to get started.': 'أضف شيئاً من المتجر للبدء.',
  'Go to the shop': 'اذهب إلى المتجر',
  'Go to checkout': 'المتابعة إلى الدفع',
  'View cart': 'عرض السلة',
  'Empty the cart': 'إفراغ السلة',
  'Updating prices': 'جارٍ تحديث الأسعار',
  'Choose a destination first': 'اختر وجهة التوصيل أولاً',
  'Cart totals': 'إجمالي السلة',
  Items: 'المنتجات',
  Delivery: 'التوصيل',
  Free: 'مجاني',
  Discount: 'الخصم',
  Tax: 'الضريبة',
  'Tax (included in the prices)': 'الضريبة (مشمولة في الأسعار)',
  Total: 'الإجمالي',
  'Discount code': 'رمز الخصم',
  Apply: 'تطبيق',
  Remove: 'إزالة',
  Code: 'الرمز',
  applied: 'مُطبّق',
  Dismiss: 'إغلاق',
  Product: 'المنتج',
  Price: 'السعر',
  Quantity: 'الكمية',
  // Destination
  'Where should we deliver?': 'أين نوصّل طلبك؟',
  '1. Which country is the delivery going to?': '١. إلى أي دولة سيذهب الطلب؟',
  'Your saved addresses': 'عناوينك المحفوظة',
  'Loading destinations': 'جارٍ تحميل الوجهات',
  'Loading areas': 'جارٍ تحميل المناطق',
  // Account drawer
  'Your account': 'حسابك',
  'Sign out': 'تسجيل الخروج',
  'Forgot your password?': 'نسيت كلمة المرور؟',
  Checkout: 'الدفع',
  // Cookies and analytics
  'Cookies and analytics': 'ملفات تعريف الارتباط والتحليلات',
  'We would like to count which pages and products are viewed, to improve the shop. No names, phone numbers or addresses are shared.':
    'نود إحصاء الصفحات والمنتجات التي تُشاهد لتحسين المتجر. لا تتم مشاركة أي أسماء أو أرقام هواتف أو عناوين.',
  'No thanks': 'لا، شكراً',
  Allow: 'موافق',
  'Stop analytics': 'إيقاف التحليلات',
  'Allow analytics': 'السماح بالتحليلات',
  'Sold out': 'نفد من المخزون',
};

interface LocaleValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (text: string) => string;
}

const LocaleContext = createContext<LocaleValue>({
  locale: 'en',
  setLocale: () => undefined,
  t: (text) => text,
});

/**
 * Keeps the chosen language, marks the page with its language and direction,
 * and remounts what is below when it changes so every number and date is
 * formatted again. The address does not change, so the same page stays open.
 */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [stored, setStored] = useStored<Locale>('mst-locale');
  const locale: Locale = stored === 'ar' ? 'ar' : 'en';
  // Formats read this while rendering, so it is set before the children render.
  setFormatLocale(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = DIRECTION[locale];
  }, [locale]);

  const value = useMemo<LocaleValue>(
    () => ({
      locale,
      setLocale: setStored,
      t: (text) => (locale === 'ar' ? (ar[text] ?? text) : text),
    }),
    [locale, setStored],
  );
  return (
    <LocaleContext.Provider value={value}>
      <Fragment key={locale}>{children}</Fragment>
    </LocaleContext.Provider>
  );
}

/** `const { t } = useLocale()`; `t('Cart')` is the text in the chosen language. */
export const useLocale = () => useContext(LocaleContext);

/** Switches between English and Arabic. */
export function LanguageSwitch() {
  const { locale, setLocale, t } = useLocale();
  const next: Locale = locale === 'en' ? 'ar' : 'en';
  return (
    <button
      type="button"
      onClick={() => setLocale(next)}
      lang={next}
      aria-label={`${t('Language')}: ${next === 'ar' ? 'العربية' : 'English'}`}
      className="inline-flex min-h-9 items-center rounded-full border border-border px-3 text-sm font-medium hover:border-primary hover:text-primary"
    >
      {next === 'ar' ? 'العربية' : 'English'}
    </button>
  );
}
