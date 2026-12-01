/** Wording for the information pages. Edit here; no code changes needed. */

export const FAQ: { question: string; answer: string }[] = [
  {
    question: 'Which countries do you deliver to?',
    answer:
      'We deliver in Sri Lanka and Qatar. The delivery address decides which country’s store you shop from, so the prices, stock and currency you see always match where the order is going.',
  },
  {
    question: 'Can I order for family in another country?',
    answer:
      'Yes. Choose their country and area as the destination, then enter their name and phone number as the recipient. You pay in the currency of the country the order is delivered to. Each country keeps its own cart.',
  },
  {
    question: 'How do I pay?',
    answer:
      'Pay in cash to the driver when the order arrives. Online card payment is not open yet.',
  },
  {
    question: 'What is the delivery code?',
    answer:
      'Every order has a 6-digit code, shown on the order page. The recipient gives it to the driver to receive the parcel, so nobody else can take it. Keep it private until the driver is at the door.',
  },
  {
    question: 'How much is delivery?',
    answer:
      'The fee depends on the delivery area and is shown in your cart and at checkout before you place the order. It is never added afterwards.',
  },
  {
    question: 'Can I cancel an order?',
    answer:
      'Yes, until the warehouse starts picking it. Open the order under My account and choose Cancel order. After picking starts, please contact us.',
  },
  {
    question: 'Why is a product sold out or missing?',
    answer:
      'Each country has its own stock, held by the local team. A product that is available in one country may not be in the other, and the list updates as stock changes.',
  },
  {
    question: 'I forgot my password. What now?',
    answer:
      'Use Forgot your password on the sign-in page. We send a 6-digit code, valid for 10 minutes. After you choose a new password you are signed out on every device.',
  },
];

export interface Article {
  slug: string;
  title: string;
  summary: string;
  category: string;
  body: string[];
}

export const ARTICLES: Article[] = [
  {
    slug: 'how-an-order-reaches-your-door',
    title: 'How an order reaches your door',
    summary: 'From the moment you tap Place order to the knock on the door.',
    category: 'Household',
    body: [
      'Your order is confirmed the moment you place it, and the local team in the destination country sees it straight away.',
      'The warehouse picks and packs the items, and the order moves to ready for dispatch. A driver from the same country is assigned and sets off. You can follow each step on the order page.',
      'When the driver arrives, the recipient gives the 6-digit delivery code and pays in cash. The order is then marked as delivered.',
    ],
  },
  {
    slug: 'ordering-for-family-abroad',
    title: 'Ordering for family in the other country',
    summary: 'One account, two countries, and the right currency every time.',
    category: 'Staples',
    body: [
      'Choose the country and area where the groceries should arrive, using Deliver to at the top of the page. The store changes to that country’s products and prices.',
      'At checkout, enter the recipient’s name and phone number with the country code, so the driver can call. Add a note for the gate, the floor or the best time.',
      'Share the delivery code with them. They will need it to receive the order.',
    ],
  },
  {
    slug: 'keeping-fresh-food-fresh',
    title: 'Keeping fresh food fresh at home',
    summary: 'A few simple habits that make vegetables and fruit last longer.',
    category: 'Fresh',
    body: [
      'Unpack your order soon after it arrives. Put dairy and anything chilled in the fridge first.',
      'Keep leafy vegetables dry and loosely wrapped. Store tomatoes and bananas out of the fridge, and onions and potatoes in a cool, dark place, apart from each other.',
      'Wash fruit and vegetables just before you use them, not before you store them.',
    ],
  },
  {
    slug: 'your-delivery-code',
    title: 'Why we ask for a delivery code',
    summary: 'A small step that keeps your parcel safe.',
    category: 'Dairy',
    body: [
      'Each order gets its own 6-digit code. It is shown only to you, on your order page.',
      'The driver cannot finish the delivery without it, so a parcel cannot be handed to the wrong person or marked delivered by mistake.',
      'Share the code only when the driver is at the door.',
    ],
  },
];

export const LEGAL_NOTE =
  'This text is a draft prepared for review by a lawyer in each country before launch. It is not yet final.';

export interface Section {
  heading: string;
  text: string[];
}

export const PRIVACY: Section[] = [
  {
    heading: 'What we collect',
    text: [
      'Your name, email address or phone number, and password (kept only in a protected, one-way form). For each order we keep the recipient’s name, phone number and delivery address, and what was ordered.',
    ],
  },
  {
    heading: 'How we use it',
    text: [
      'To take and deliver your orders, to let you sign in, to answer your messages, and to keep the service safe. We do not sell your data.',
    ],
  },
  {
    heading: 'Who can see it',
    text: [
      'Our staff in the country of delivery can see the orders they need to prepare and deliver. A driver sees only the recipient’s name, phone number and address for an order assigned to them.',
    ],
  },
  {
    heading: 'Your choices',
    text: [
      'You can see and change your saved addresses at any time. Contact us to ask for a copy of your data or to have your account removed.',
    ],
  },
];

export const RETURNS: Section[] = [
  {
    heading: 'Check your order on delivery',
    text: [
      'Please check the items when the driver arrives. If something is missing, damaged or not what you ordered, tell the driver and contact us the same day.',
    ],
  },
  {
    heading: 'Refunds',
    text: [
      'For items that are missing, damaged or wrong, we will replace them or refund the price in the currency you paid. Refunds are made in the way you paid.',
    ],
  },
  {
    heading: 'Fresh and chilled goods',
    text: [
      'For food safety, fresh and chilled goods cannot be returned once delivered unless they are faulty.',
    ],
  },
  {
    heading: 'Cancelling',
    text: [
      'You can cancel an order yourself until the warehouse starts picking it. After that, contact us.',
    ],
  },
];

export const TERMS: Section[] = [
  {
    heading: 'Using the service',
    text: [
      'You must give correct delivery and contact details. The delivery destination decides which country’s store, prices and currency apply to your order.',
    ],
  },
  {
    heading: 'Prices and availability',
    text: [
      'Prices and stock are set by the local team in each country and can change. The price you see in your cart at checkout is the price you pay, including the delivery fee shown.',
    ],
  },
  {
    heading: 'Orders and delivery',
    text: [
      'An order is accepted when you receive its confirmation. Delivery needs the 6-digit delivery code. If nobody can receive the order, the driver may return it and we will contact you.',
    ],
  },
  {
    heading: 'Payment',
    text: [
      'Payment is in cash on delivery, in the currency of the delivery country.',
    ],
  },
  {
    heading: 'Your account',
    text: [
      'Keep your password and delivery codes private. Tell us at once if you think someone else has used your account.',
    ],
  },
];
