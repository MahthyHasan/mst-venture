import {
  Alert,
  Badge,
  Button,
  Card,
  MarketList,
  PageShell,
  Spinner,
  TextField,
} from '@mst/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Design sample',
  robots: { index: false, follow: false },
};

// Sample text only. Arabic wording needs review (task B-07).
const samples = [
  {
    lang: 'en',
    dir: 'ltr',
    heading: 'English, left to right',
    field: 'Recipient name',
    hint: 'The person who receives the delivery',
    save: 'Save',
    cancel: 'Cancel',
    success: 'Address saved',
    loading: 'Loading',
    open: 'Open',
    closed: 'Not open yet',
    empty: 'No markets are set up',
    market: 'Qatar',
  },
  {
    lang: 'ar',
    dir: 'rtl',
    heading: 'العربية، من اليمين إلى اليسار',
    field: 'اسم المستلم',
    hint: 'الشخص الذي يستلم الطلب',
    save: 'حفظ',
    cancel: 'إلغاء',
    success: 'تم حفظ العنوان',
    loading: 'جارٍ التحميل',
    open: 'متاح',
    closed: 'غير متاح بعد',
    empty: 'لا توجد أسواق',
    market: 'قطر',
  },
] as const;

export default function DesignSample() {
  return (
    <PageShell title="Design sample" subtitle="Shared components">
      {samples.map((text) => (
        <section
          key={text.lang}
          lang={text.lang}
          dir={text.dir}
          className="flex flex-col gap-3 text-start"
        >
          <h2 className="text-xl font-semibold">{text.heading}</h2>
          <Card>
            <div className="flex flex-col gap-3">
              <TextField label={text.field} hint={text.hint} />
              <div className="flex flex-wrap items-center gap-2">
                <Button>{text.save}</Button>
                <Button variant="secondary">{text.cancel}</Button>
                <Badge tone="warning">{text.closed}</Badge>
              </div>
              <Spinner label={text.loading} />
            </div>
          </Card>
          <Alert tone="success" title={text.success} />
          <MarketList
            labels={text}
            markets={[
              {
                countryCode: 'QA',
                name: text.market,
                currency: 'QAR',
                currencyExponent: 2,
                timeZone: 'Asia/Qatar',
                isEnabled: true,
              },
            ]}
          />
        </section>
      ))}
    </PageShell>
  );
}
