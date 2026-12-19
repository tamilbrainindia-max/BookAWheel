interface VehicleIconProps {
  slug?: string;
  icon?: string;
  className?: string;
}

/**
 * Crisp, recognizable custom SVG symbols for every Indian Passenger & Non-Passenger vehicle type.
 */
export function VehicleIcon({ slug = '', icon = '', className = 'h-7 w-7' }: VehicleIconProps) {
  const key = (icon || slug).toLowerCase();

  // Indian 3-Wheeler Auto Rickshaw (curved canopy, windshield, single front wheel)
  if (key === 'auto') {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Auto Rickshaw">
        <path
          d="M8 22V12C8 8.5 11 6 15 6H29C33.5 6 37 9 38.5 14L41 18V22H8Z"
          fill="#f59e0b"
          fillOpacity="0.22"
          stroke="#fbbf24"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M13 6H27V14H13V6Z" fill="#0f172a" stroke="#fbbf24" strokeWidth="1.6" />
        <path d="M29 7L35.5 14H29V7Z" fill="#38bdf8" fillOpacity="0.4" stroke="#fbbf24" strokeWidth="1.6" />
        <circle cx="15" cy="24" r="3.5" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="35" cy="24" r="3.5" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="40.5" cy="18.5" r="1.4" fill="#fef08a" />
      </svg>
    );
  }

  // Acting Driver (Steering Wheel + Driver Badge)
  if (key.includes('acting') || key.includes('driver')) {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-label="Acting Driver">
        <circle cx="18" cy="18" r="13" stroke="#38bdf8" strokeWidth="2.4" fill="#38bdf8" fillOpacity="0.12" />
        <circle cx="18" cy="18" r="3.2" fill="#f59e0b" />
        <path d="M6 16H15M21 16H30M18 21V30" stroke="#38bdf8" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    );
  }

  // SUV / MUV (Tall boxy 7-seater silhouette)
  if (key.includes('suv')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="SUV">
        <path
          d="M5 22V14L9 8H33L38 14L43 16V22H5Z"
          fill="#38bdf8"
          fillOpacity="0.2"
          stroke="#38bdf8"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M11 10H19V14H9L11 10ZM21 10H31L34 14H21V10Z" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.4" />
        <circle cx="13" cy="24" r="3.8" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="35" cy="24" r="3.8" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // Sedan AC (3-box sleek car with boot)
  if (key.includes('sedan')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Sedan">
        <path
          d="M4 22V16L9 15L14 9H30L36 15L43 16.5V22H4Z"
          fill="#fbbf24"
          fillOpacity="0.18"
          stroke="#fbbf24"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M15.5 11H29L33 15H12.5L15.5 11Z" fill="#38bdf8" fillOpacity="0.35" stroke="#fbbf24" strokeWidth="1.4" />
        <circle cx="13" cy="24" r="3.5" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="35" cy="24" r="3.5" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // Van / Tempo Traveller (Tall minibus with windows)
  if (key.includes('van')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Van">
        <path
          d="M5 22V9C5 7.5 6.5 6 8 6H35L42 13V22H5Z"
          fill="#a78bfa"
          fillOpacity="0.2"
          stroke="#c4b5fd"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <rect x="9" y="9" width="7" height="5" rx="1" fill="#0f172a" stroke="#c4b5fd" strokeWidth="1.4" />
        <rect x="19" y="9" width="7" height="5" rx="1" fill="#0f172a" stroke="#c4b5fd" strokeWidth="1.4" />
        <path d="M29 9H34L38.5 14H29V9Z" fill="#38bdf8" fillOpacity="0.35" stroke="#c4b5fd" strokeWidth="1.4" />
        <circle cx="13" cy="24" r="3.6" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="35" cy="24" r="3.6" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // Load Auto (3-wheeler Ape with open rear cargo carrier)
  if (key.includes('load-auto')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Load Auto">
        <rect x="5" y="11" width="21" height="11" rx="1.5" fill="#38bdf8" fillOpacity="0.2" stroke="#38bdf8" strokeWidth="2" />
        <path d="M5 15H26" stroke="#38bdf8" strokeWidth="1.5" />
        <path
          d="M26 22V8H35L41 15V22H26Z"
          fill="#f59e0b"
          fillOpacity="0.24"
          stroke="#fbbf24"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="13" cy="24" r="3.4" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="36" cy="24" r="3.4" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // Mini Tempo / Pickup (Tata Ace / Dost)
  if (key.includes('tempo')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Mini Tempo">
        <rect x="4" y="13" width="24" height="9" rx="1" fill="#10b981" fillOpacity="0.2" stroke="#34d399" strokeWidth="2" />
        <path d="M28 22V9H37L43 15V22H28Z" fill="#10b981" fillOpacity="0.28" stroke="#34d399" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="13" cy="24" r="3.6" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="36" cy="24" r="3.6" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // Lorry / Mini Truck
  if (key.includes('lorry')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Lorry">
        <rect x="3" y="6" width="27" height="16" rx="2" fill="#38bdf8" fillOpacity="0.2" stroke="#38bdf8" strokeWidth="2.2" />
        <path d="M30 22V11H38L44 16V22H30Z" fill="#f59e0b" fillOpacity="0.25" stroke="#fbbf24" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="11" cy="24" r="3.8" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="21" cy="24" r="3.8" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="37" cy="24" r="3.8" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // Tractor (Large rear wheel + small front wheel + exhaust)
  if (key.includes('tractor')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Tractor">
        <path d="M12 19V9H24V14H36L39 19H12Z" fill="#10b981" fillOpacity="0.22" stroke="#34d399" strokeWidth="2.2" strokeLinejoin="round" />
        <path d="M31 14V8" stroke="#94a3b8" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="14" cy="21" r="6.2" fill="#0f172a" stroke="#f8fafc" strokeWidth="2.2" />
        <circle cx="14" cy="21" r="2" fill="#34d399" />
        <circle cx="35" cy="23.5" r="3.5" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // JCB / Backhoe Loader (Yellow cab + front bucket + rear boom arm)
  if (key.includes('jcb')) {
    return (
      <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="JCB">
        <path d="M15 21V11H27V21H15Z" fill="#f59e0b" fillOpacity="0.3" stroke="#fbbf24" strokeWidth="2.2" />
        <rect x="18" y="13" width="6" height="4" fill="#0f172a" stroke="#fbbf24" strokeWidth="1.2" />
        {/* Front loader arm + bucket */}
        <path d="M27 16L36 16L41 21H36" stroke="#fbbf24" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M39 17L44 22H38" fill="#f59e0b" stroke="#fbbf24" strokeWidth="1.8" strokeLinejoin="round" />
        {/* Rear backhoe boom */}
        <path d="M15 17L9 9L4 15L7 19" stroke="#fbbf24" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="18" cy="23.5" r="3.8" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
        <circle cx="29" cy="24" r="3.2" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      </svg>
    );
  }

  // Default: Compact Mini / Hatchback Car
  return (
    <svg viewBox="0 0 48 32" fill="none" className={className} aria-label="Car">
      <path
        d="M7 22V15L13 9H30L37 15L41 16.5V22H7Z"
        fill="#fbbf24"
        fillOpacity="0.2"
        stroke="#fbbf24"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path d="M14.5 11H28.5L33 15H11.5L14.5 11Z" fill="#38bdf8" fillOpacity="0.3" stroke="#fbbf24" strokeWidth="1.4" />
      <circle cx="14" cy="24" r="3.5" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
      <circle cx="34" cy="24" r="3.5" fill="#0f172a" stroke="#f8fafc" strokeWidth="2" />
    </svg>
  );
}
