export const SITE = {
  name: 'BookAWheel',
  legalName: 'BOOKAWHEEL',
  url: 'https://bookawheel.com',
  apiUrl: 'https://api.bookawheel.com',
  adminUrl: 'https://bookawheel.com/admin/',
  webCustomerUrl: 'https://bookawheel.com/admin/#customer',
  webDriverUrl: 'https://bookawheel.com/admin/#driver',
  customerApkUrl:
    'https://github.com/tamilbrainindia-max/BookAWheel/releases/latest/download/BookAWheel-Customer.apk',
  driverApkUrl:
    'https://github.com/tamilbrainindia-max/BookAWheel/releases/latest/download/BookAWheel-Driver.apk',
  releasesUrl: 'https://github.com/tamilbrainindia-max/BookAWheel/releases/latest',
  phone: '+91 96293 49566',
  phoneHref: 'tel:+919629349566',
  email: 'petershiyammi@gmail.com',
  msme: 'UDYAM-TN-18-0116620',
  address: {
    street: '15, RC Church Compound, Eruvadi',
    city: 'Tirunelveli',
    state: 'Tamil Nadu',
    postalCode: '627103',
    country: 'IN',
  },
  geo: {
    lat: 8.4426,
    lng: 77.5677,
  },
};

export interface ServiceItem {
  slug: string;
  name: string;
  shortName: string;
  mode: 'POINT_TO_POINT' | 'PACKAGE' | 'HOURLY_SITE';
  modeLabel: string;
  emoji: string;
  priceHeadline: string;
  minPrice: number;
  maxPrice: number;
  unit: string;
  title: string;
  metaDescription: string;
  keywords: string[];
  heroHeadline: string;
  heroSub: string;
  useCases: string[];
  pricingBreakdown: { label: string; value: string }[];
  faqs: { q: string; a: string }[];
}

export const SERVICES: ServiceItem[] = [
  {
    slug: 'auto-rickshaw-booking',
    name: 'Auto Rickshaw Booking',
    shortName: 'Auto Rickshaw',
    mode: 'POINT_TO_POINT',
    modeLabel: 'Point-to-Point Ride',
    emoji: '🛺',
    priceHeadline: 'Base ₹40 • ₹14 / km',
    minPrice: 40,
    maxPrice: 350,
    unit: 'trip',
    title: 'Auto Rickshaw Booking in Tirunelveli & Eruvadi | BookAWheel',
    metaDescription:
      'Book verified local auto rickshaws in Eruvadi, Vallioor, Nanguneri & Tirunelveli with transparent ₹40 base fare, live GPS tracking, and 4-digit Start-Ride OTP.',
    keywords: [
      'auto rickshaw booking Tirunelveli',
      'auto booking Eruvadi',
      'online auto booking Tamil Nadu',
      'local auto near me Vallioor',
      'BookAWheel auto',
    ],
    heroHeadline: 'Instant Local Auto Rickshaw Booking with Transparent Fares',
    heroSub:
      'Skip haggling at bus stands and hospital gates. Book verified local auto drivers with upfront distance fares, live mobile GPS tracking, and 4-digit Start-Ride OTP.',
    useCases: [
      'Daily market, school, college, and office commutes',
      'Hospital visits and clinic pickups across Eruvadi, Vallioor, and Nanguneri',
      'Bus stand and railway station drops with zero waiting',
      'Scheduled early-morning auto pre-bookings',
    ],
    pricingBreakdown: [
      { label: 'Base Fare', value: '₹40' },
      { label: 'Distance Rate', value: '₹14 / km' },
      { label: 'Ride Time Rate', value: '₹1.50 / min' },
      { label: 'Payment', value: 'Cash or Direct UPI to Driver' },
    ],
    faqs: [
      {
        q: 'How much does an auto rickshaw cost on BookAWheel?',
        a: 'Auto rides start at a ₹40 base fare plus ₹14 per km and ₹1.50 per minute, shown upfront before you confirm.',
      },
      {
        q: 'Can I pre-book an auto for an early morning bus or train?',
        a: 'Yes! Use Scheduled Pre-Booking in the BookAWheel app. Our system assigns a verified driver and sends a 30-minute reminder before pickup.',
      },
    ],
  },
  {
    slug: 'car-cab-rental',
    name: 'Car & Cab Rental',
    shortName: 'Car / Cab',
    mode: 'POINT_TO_POINT',
    modeLabel: 'Point-to-Point Ride',
    emoji: '🚗',
    priceHeadline: 'Base ₹80 • ₹18 / km',
    minPrice: 80,
    maxPrice: 3500,
    unit: 'trip',
    title: 'Car & Cab Rental in Tirunelveli, Eruvadi & Vallioor | BookAWheel',
    metaDescription:
      'Book clean AC hatchbacks and sedans in Tirunelveli, Eruvadi, Vallioor & Nanguneri. Transparent ₹18/km cab fares, airport drops, live GPS & 4-digit OTP.',
    keywords: [
      'cab booking Tirunelveli',
      'car rental Eruvadi',
      'taxi service Vallioor',
      'Tirunelveli to Tuticorin airport cab',
      'outstation cab Tamil Nadu',
    ],
    heroHeadline: 'Reliable AC Car & Cab Rentals for Town & Outstation Trips',
    heroSub:
      'Comfortable hatchbacks and sedans for railway station drops, airport transfers, family visits, and business travel with verified local drivers.',
    useCases: [
      'Tirunelveli Junction & Nagercoil railway station transfers',
      'Tuticorin (Thoothukudi), Madurai, and Trivandrum airport drops',
      'AC family outings, hospital trips, and business travel',
      'Pre-booked one-way and round-trip outstation cabs',
    ],
    pricingBreakdown: [
      { label: 'Base Fare', value: '₹80' },
      { label: 'Distance Rate', value: '₹18 / km' },
      { label: 'Ride Time Rate', value: '₹2 / min' },
      { label: 'Safety', value: '4-Digit Start-Ride OTP + Live GPS' },
    ],
    faqs: [
      {
        q: 'Can I book a cab from Eruvadi or Vallioor to Tuticorin or Madurai Airport?',
        a: 'Yes, you can schedule an airport cab in advance on BookAWheel with upfront route fare estimates and live driver tracking.',
      },
      {
        q: 'Are all BookAWheel cab drivers KYC verified?',
        a: 'Every driver is verified with Driving License, Vehicle RC, and Insurance before going live on BookAWheel.',
      },
    ],
  },
  {
    slug: 'van-tempo-traveller',
    name: 'Van & Tempo Traveller Rental',
    shortName: 'Van / Tempo',
    mode: 'PACKAGE',
    modeLabel: 'Package & Pre-Book',
    emoji: '🚐',
    priceHeadline: 'From ₹450 • ₹24 / km',
    minPrice: 450,
    maxPrice: 8000,
    unit: 'package',
    title: 'Van & Tempo Traveller Rental in Tirunelveli & Tamil Nadu | BookAWheel',
    metaDescription:
      'Hire spacious vans and Tempo Travellers in Tirunelveli, Eruvadi & Vallioor for weddings, temple tours, family trips, and airport group transfers.',
    keywords: [
      'van rental Tirunelveli',
      'tempo traveller booking Tamil Nadu',
      'wedding van hire Eruvadi',
      'temple tour van Tirunelveli',
      'group travel van rental',
    ],
    heroHeadline: 'Spacious Vans & Tempo Travellers for Family & Group Travel',
    heroSub:
      'Pre-book verified vans for weddings, temple tours, church functions, college trips, and airport group transfers with transparent package pricing.',
    useCases: [
      'Wedding guest shuttles and family functions',
      'Temple tours (Tiruchendur, Kanyakumari, Rameshwaram, Madurai)',
      'Group airport & railway station pickups with luggage',
      'Local goods and parcel transport',
    ],
    pricingBreakdown: [
      { label: 'Base Package', value: '₹450 (min 2 hrs)' },
      { label: 'Distance Rate', value: '₹24 / km' },
      { label: 'Hourly Wait / Package', value: '₹300 / hr' },
      { label: 'Mobilization', value: '₹100' },
    ],
    faqs: [
      {
        q: 'How early should I pre-book a Van or Tempo Traveller?',
        a: 'We recommend booking at least 6 hours in advance for weddings or outstation group trips so our dispatch team locks in the best driver.',
      },
    ],
  },
  {
    slug: 'jcb-excavator-rental',
    name: 'JCB & Backhoe Loader Rental',
    shortName: 'JCB / Backhoe',
    mode: 'HOURLY_SITE',
    modeLabel: 'Hourly Site Work',
    emoji: '🚜',
    priceHeadline: '₹1,100 / hr • Live Timer',
    minPrice: 1100,
    maxPrice: 12000,
    unit: 'hour',
    title: 'JCB Rental in Tirunelveli & Eruvadi — Hourly Backhoe Hire | BookAWheel',
    metaDescription:
      'Book JCB 3DX backhoe loaders on hourly rates (₹1,100/hr) in Tirunelveli, Eruvadi, Vallioor & Nanguneri with live start/pause/end work timer & GPS pin.',
    keywords: [
      'JCB rental Tirunelveli',
      'JCB hire Eruvadi',
      'JCB hourly rate Tamil Nadu',
      'backhoe loader rental Vallioor',
      'earthmoving JCB booking near me',
    ],
    heroHeadline: 'Hourly JCB & Backhoe Loader Rental with Live Work Timer',
    heroSub:
      'Drop a single GPS pin on your plot, farmland, or construction site. Track exact billable minutes with Start, Pause, Resume, and End work logs verified by 4-digit OTP.',
    useCases: [
      'Foundation digging, trenching, and house plot levelling',
      'Farmland bush clearing, bund making, and pond desilting',
      'Construction debris clearing and sand/gravel loading',
      'Road-side drainage and pipeline excavation',
    ],
    pricingBreakdown: [
      { label: 'Hourly Rate', value: '₹1,100 / hr (min 1 hr)' },
      { label: 'Mobilization Fee', value: '₹300' },
      { label: 'Billing Accuracy', value: 'Live Start / Pause / Resume Timer' },
      { label: 'Verification', value: '4-Digit Start-Work OTP' },
    ],
    faqs: [
      {
        q: 'How does BookAWheel prevent billing disputes on hourly JCB rentals?',
        a: 'The timer starts only after you share your 4-digit OTP with the JCB operator, and you can see live Start, Pause, Resume, and End timestamps in the app.',
      },
      {
        q: 'Can I drop a map pin in the middle of farmland without a street address?',
        a: 'Yes! Use our "Pick Exact Location on Map" tool to drop a GPS pin directly on your work site.',
      },
    ],
  },
  {
    slug: 'tractor-tipper-rental',
    name: 'Tractor & Tipper Rental',
    shortName: 'Tractor / Tipper',
    mode: 'HOURLY_SITE',
    modeLabel: 'Hourly Site Work',
    emoji: '🌾',
    priceHeadline: '₹700 / hr • Live Timer',
    minPrice: 700,
    maxPrice: 7000,
    unit: 'hour',
    title: 'Tractor & Tipper Rental in Tirunelveli & Eruvadi | BookAWheel',
    metaDescription:
      'Hire tractors and tippers at ₹700/hr in Tirunelveli, Eruvadi, Vallioor & Nanguneri for ploughing, farm work, sand/gravel shifting & site hauling.',
    keywords: [
      'tractor rental Tirunelveli',
      'tractor hire Eruvadi',
      'tipper tractor booking Tamil Nadu',
      'farm tractor rental near Vallioor',
      'sand gravel hauling tractor',
    ],
    heroHeadline: 'Affordable Hourly Tractor & Tipper Rentals for Farms & Sites',
    heroSub:
      'Book verified local tractor operators for agricultural ploughing, rotavator work, and tipper hauling with live hourly billing and GPS tracking.',
    useCases: [
      'Agricultural land ploughing, tilling, and rotavator work',
      'Sand, gravel, brick, and M-sand tipper shifting',
      'Coconut, banana, and paddy harvest transport',
      'Site clearing and soil dumping',
    ],
    pricingBreakdown: [
      { label: 'Hourly Rate', value: '₹700 / hr (min 1 hr)' },
      { label: 'Mobilization Fee', value: '₹200' },
      { label: 'Billing Accuracy', value: 'Live Start / Pause / Resume Timer' },
      { label: 'Payment', value: 'Direct Cash / UPI to Operator' },
    ],
    faqs: [
      {
        q: 'What is the hourly rate for hiring a tractor on BookAWheel?',
        a: 'Tractor and tipper rentals start at ₹700/hour (minimum 1 hour) plus a ₹200 mobilization fee, tracked live with our work-site timer.',
      },
    ],
  },
];

export interface LocationItem {
  slug: string;
  name: string;
  district: string;
  title: string;
  metaDescription: string;
  keywords: string[];
  intro: string;
  nearbyAreas: string[];
  highlights: string[];
}

export const LOCATIONS: LocationItem[] = [
  {
    slug: 'tirunelveli',
    name: 'Tirunelveli',
    district: 'Tirunelveli District, Tamil Nadu',
    title: 'Auto, Car, Van, JCB & Tractor Booking in Tirunelveli | BookAWheel',
    metaDescription:
      'BookAWheel connects Tirunelveli with verified local Auto Rickshaws, Cabs, Vans, JCB excavators & Tractors. Live GPS, upfront fares & 4-digit OTP.',
    keywords: [
      'BookAWheel Tirunelveli',
      'auto booking Tirunelveli',
      'cab rental Tirunelveli',
      'JCB rental Tirunelveli',
      'tractor hire Tirunelveli',
      'vehicle rental app Tirunelveli',
    ],
    intro:
      'From Tirunelveli Junction and Palayamkottai to Nanguneri, Vallioor, and Eruvadi, BookAWheel brings passenger rides and heavy site equipment together in one fast app.',
    nearbyAreas: [
      'Palayamkottai',
      'Tirunelveli Junction',
      'Melapalayam',
      'Nanguneri',
      'Vallioor',
      'Eruvadi',
      'Kalakad',
      'Cheranmahadevi',
      'Ambasamudram',
    ],
    highlights: [
      'Instant point-to-point Auto & AC Cab dispatch across town and highways',
      'Hourly JCB 3DX & Tractor rentals with live start/pause work timers',
      'Pre-booked Vans for temple tours, weddings, and airport drops',
      'MSME-registered Tirunelveli enterprise (UDYAM-TN-18-0116620)',
    ],
  },
  {
    slug: 'eruvadi',
    name: 'Eruvadi',
    district: 'Tirunelveli District, Tamil Nadu (627103)',
    title: 'Auto, Cab, Van, JCB & Tractor Booking in Eruvadi | BookAWheel',
    metaDescription:
      'Headquartered in Eruvadi (627103). Book local Autos, Cars, Vans, JCBs & Tractors across Eruvadi, Vallioor, Kalakad & Nanguneri with live GPS.',
    keywords: [
      'auto booking Eruvadi',
      'cab service Eruvadi',
      'JCB rental Eruvadi',
      'tractor rental Eruvadi',
      'Vallioor taxi and auto app',
      'BookAWheel Eruvadi',
    ],
    intro:
      'Headquartered right in Eruvadi (627103), BookAWheel serves Eruvadi, Vallioor, Kalakad, Nanguneri, and surrounding villages with 24/7 local vehicle and equipment rentals.',
    nearbyAreas: [
      'Eruvadi',
      'Vallioor',
      'Kalakad',
      'Nanguneri',
      'Thirukurungudi',
      'Panagudi',
      'Vadakankulam',
      'Moolakaraipatti',
    ],
    highlights: [
      'Fast local auto pickups for schools, hospitals, and Vallioor bus/train connections',
      'Verified local JCB & Tractor operators for farms and house plots',
      '0% Commission Pass option helping Eruvadi & Vallioor drivers keep 100% of fares',
      'Direct local support on +91 96293 49566',
    ],
  },
];

export const HOME_FAQS = [
  {
    q: 'What vehicles can I book on BookAWheel?',
    a: 'BookAWheel lets you book Auto Rickshaws, AC Cars/Cabs, Vans/Tempo Travellers, JCB Backhoe Loaders, and Tractors/Tippers — all from one Android or Web app.',
  },
  {
    q: 'How does the 4-digit Start-Ride OTP work?',
    a: 'Every booking generates a free 4-digit OTP visible only to the customer. The driver or JCB operator enters that OTP to start the trip or hourly work timer, guaranteeing transparent billing.',
  },
  {
    q: 'How can I download the BookAWheel Android App?',
    a: 'You can download the official BookAWheel Customer APK and Driver APK directly from bookawheel.com/#download or launch the instant Web App in your browser.',
  },
  {
    q: 'How much commission does BookAWheel charge drivers?',
    a: 'Drivers and JCB/Tractor operators can choose either flexible per-trip commission (10–12%) or a flat 0%-Commission Weekly (₹149) / Monthly (₹499) Pass where they keep 100% of customer fares.',
  },
  {
    q: 'Where is BookAWheel currently available?',
    a: 'BookAWheel is headquartered in Eruvadi, Tirunelveli District, Tamil Nadu (MSME UDYAM-TN-18-0116620) and is built to expand across towns and cities pan-India.',
  },
];
