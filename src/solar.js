/**
 * Accurate NOAA / Meeus Astronomical Solar Position Calculator
 * with Israel Statutory DST (IST UTC+2 / IDT UTC+3) and site North-arrow orientation.
 *
 * World coordinate convention (Three.js):
 *   +X = plan-Right, -Z = plan-Up, +Y = Up.
 *   northAngleDeg = clockwise degrees from plan-Up (-Z) to True North.
 *   For a sun at true azimuth `az` (deg CW from True North) and `alt` (deg above horizon):
 *     worldBearing = az + northAngleDeg  (deg CW from -Z)
 *     sunDir = (cos(alt) * sin(worldBearing), sin(alt), -cos(alt) * cos(worldBearing))
 */

export const DEFAULT_SITE = {
  lat: 32.967131364182585,
  lon: 35.09617743148393,
  northAngleDeg: -16.13, // Exact CAD North Arrow angle (also loaded from meta.site.northAngleDeg)
  timezone: 'Asia/Jerusalem',
  locationLabel: '32.97°N, 35.10°E',
};

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function parseIsoDate(dateStr) {
  if (typeof dateStr === 'string') {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateStr.trim());
    if (m) {
      const year = Number(m[1]);
      const month = Math.min(12, Math.max(1, Number(m[2])));
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const day = Math.min(maxDay, Math.max(1, Number(m[3])));
      return { year, month, day };
    }
  }
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

export function formatIsoDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function dateToDayOfYear(dateStr) {
  const { year, month, day } = parseIsoDate(dateStr);
  const start = Date.UTC(year, 0, 0);
  const current = Date.UTC(year, month - 1, day);
  return Math.max(1, Math.min(366, Math.round((current - start) / 86400000)));
}

export function dayOfYearToIsoDate(doy, year = 2026) {
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDoy = isLeap ? 366 : 365;
  const wrapped = ((((Math.round(doy) - 1) % maxDoy) + maxDoy) % maxDoy) + 1;
  const d = new Date(Date.UTC(year, 0, wrapped));
  return formatIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function formatShortDate(dateStr) {
  const { year, month, day } = parseIsoDate(dateStr);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[month - 1]} ${day}`;
}

export function formatHoursHHMM(hours) {
  if (!Number.isFinite(hours)) return '--:--';
  const totalMins = ((Math.round(hours * 60) % 1440) + 1440) % 1440;
  const hh = Math.floor(totalMins / 60);
  const mm = totalMins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function parseTimeToHours(val) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.min(23.99, Math.max(0, val));
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const hm = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
    if (hm) {
      const h = Number(hm[1]);
      const m = Number(hm[2]);
      if (Number.isFinite(h) && Number.isFinite(m)) {
        return Math.min(23.99, Math.max(0, h + m / 60));
      }
    }
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) {
      return Math.min(23.99, Math.max(0, asNum));
    }
  }
  return null;
}

/**
 * Israel DST rule (statutory since 2013):
 *   Starts: Friday before the last Sunday of March at 02:00 IST -> UTC+3 (IDT)
 *   Ends:   Last Sunday of October at 02:00 IDT -> UTC+2 (IST)
 */
export function getIsraelTzOffset(year, month, day, localHour = 12) {
  const lastDayMarDow = new Date(Date.UTC(year, 2, 31)).getUTCDay(); // 0=Sun..6=Sat
  const lastSunMar = 31 - lastDayMarDow;
  const dstStartDay = lastSunMar - 2; // Friday before last Sunday of March

  const lastDayOctDow = new Date(Date.UTC(year, 9, 31)).getUTCDay();
  const dstEndDay = 31 - lastDayOctDow; // Last Sunday of October

  const key = (m, d, h) => m * 10000 + d * 100 + h;
  const cur = key(month, day, localHour);
  const start = key(3, dstStartDay, 2);
  const end = key(10, dstEndDay, 2);

  if (cur >= start && cur < end) {
    return { tzOffsetHours: 3, tzLabel: 'IDT' };
  }
  return { tzOffsetHours: 2, tzLabel: 'IST' };
}

/**
 * Computes exact Julian Day for a UTC calendar date + fractional UTC hour.
 */
function toJulianDay(year, month, day, utcHours) {
  const ms = Date.UTC(year, month - 1, day, 0, 0, 0) + utcHours * 3600000;
  return ms / 86400000 + 2440587.5;
}

/**
 * Full NOAA / Meeus solar position + sunrise/sunset/solar-noon + world-space sun vector.
 */
export function computeSolarPosition({
  lat = DEFAULT_SITE.lat,
  lon = DEFAULT_SITE.lon,
  northAngleDeg = DEFAULT_SITE.northAngleDeg,
  timezone = DEFAULT_SITE.timezone,
  date = '2026-06-21',
  timeHours = 10.5,
} = {}) {
  const { year, month, day } = parseIsoDate(date);
  const isoDate = formatIsoDate(year, month, day);
  const clampedHours = Math.min(23.99, Math.max(0, Number(timeHours) || 0));

  const { tzOffsetHours, tzLabel } = getIsraelTzOffset(year, month, day, clampedHours);
  const utcHours = clampedHours - tzOffsetHours;

  const jd = toJulianDay(year, month, day, utcHours);
  const T = (jd - 2451545.0) / 36525.0;

  // Geometric mean longitude & anomaly (degrees)
  const L0 = (280.46646 + T * (36000.76983 + 0.0003032 * T)) % 360;
  const L0Norm = (L0 + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mrad = M * DEG2RAD;
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  // Sun's equation of center (degrees)
  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;

  const trueLon = L0Norm + C;
  const omega = (125.04 - 1934.136 * T) * DEG2RAD;
  const appLonRad = (trueLon - 0.00569 - 0.00478 * Math.sin(omega)) * DEG2RAD;

  // Obliquity of the ecliptic
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const epsRad = (eps0 + 0.00256 * Math.cos(omega)) * DEG2RAD;

  // Solar declination
  const sinDecl = Math.sin(epsRad) * Math.sin(appLonRad);
  const declRad = Math.asin(Math.max(-1, Math.min(1, sinDecl)));

  // Equation of time (minutes)
  const yTan = Math.tan(epsRad * 0.5);
  const y2 = yTan * yTan;
  const L0Rad = L0Norm * DEG2RAD;
  const eotRad =
    y2 * Math.sin(2 * L0Rad) -
    2 * e * Math.sin(Mrad) +
    4 * e * y2 * Math.sin(Mrad) * Math.cos(2 * L0Rad) -
    0.5 * y2 * y2 * Math.sin(4 * L0Rad) -
    1.25 * e * e * Math.sin(2 * Mrad);
  const eotMin = 4 * eotRad * RAD2DEG;

  // True solar time (minutes) & hour angle (degrees)
  const tstMin = (((clampedHours * 60 + eotMin + 4 * lon - 60 * tzOffsetHours) % 1440) + 1440) % 1440;
  const haDeg = tstMin / 4 - 180;
  const haRad = haDeg * DEG2RAD;

  const latRad = lat * DEG2RAD;
  const cosZenith = Math.max(
    -1,
    Math.min(1, Math.sin(latRad) * Math.sin(declRad) + Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad))
  );
  const zenithDeg = Math.acos(cosZenith) * RAD2DEG;
  const rawAltDeg = 90 - zenithDeg;

  // Atmospheric refraction correction (NOAA formula)
  let refractionDeg = 0;
  if (rawAltDeg > 85) {
    refractionDeg = 0;
  } else if (rawAltDeg > 5) {
    const t = Math.tan(rawAltDeg * DEG2RAD);
    refractionDeg = (58.1 / t - 0.07 / (t * t * t) + 0.000086 / Math.pow(t, 5)) / 3600;
  } else if (rawAltDeg > -0.575) {
    refractionDeg =
      (1735 + rawAltDeg * (-518.2 + rawAltDeg * (103.4 + rawAltDeg * (-12.79 + rawAltDeg * 0.711)))) / 3600;
  } else {
    refractionDeg = -20.772 / Math.tan(rawAltDeg * DEG2RAD) / 3600;
  }
  const altitudeDeg = rawAltDeg > -2 ? rawAltDeg + refractionDeg : rawAltDeg;

  // True azimuth clockwise from True North (0°=N, 90°=E, 180°=S, 270°=W)
  const azRad = Math.atan2(
    -Math.sin(haRad),
    Math.tan(declRad) * Math.cos(latRad) - Math.sin(latRad) * Math.cos(haRad)
  );
  const azimuthDeg = ((azRad * RAD2DEG) % 360 + 360) % 360;

  // Sunrise, sunset, and solar noon (evaluated at local noon declination/EoT for clean daily times)
  const cosHaSun =
    Math.cos(90.833 * DEG2RAD) / (Math.cos(latRad) * Math.cos(declRad)) -
    Math.tan(latRad) * Math.tan(declRad);
  const solarNoonMin = 720 - 4 * lon - eotMin + tzOffsetHours * 60;
  let sunriseHours = null;
  let sunsetHours = null;
  if (cosHaSun >= -1 && cosHaSun <= 1) {
    const haSunriseDeg = Math.acos(cosHaSun) * RAD2DEG;
    sunriseHours = (solarNoonMin - 4 * haSunriseDeg) / 60;
    sunsetHours = (solarNoonMin + 4 * haSunriseDeg) / 60;
  }

  // World-space direction vector pointing FROM origin TOWARD the Sun
  const worldBearingDeg = ((azimuthDeg + northAngleDeg) % 360 + 360) % 360;
  const worldBearingRad = worldBearingDeg * DEG2RAD;
  const altRad = altitudeDeg * DEG2RAD;
  const horiz = Math.cos(altRad);
  const worldDir = {
    x: horiz * Math.sin(worldBearingRad),
    y: Math.sin(altRad),
    z: -horiz * Math.cos(worldBearingRad),
  };

  return {
    lat,
    lon,
    northAngleDeg,
    timezone,
    tzLabel,
    tzOffsetHours,
    date: isoDate,
    dayOfYear: dateToDayOfYear(isoDate),
    timeHours: clampedHours,
    timeFormatted: formatHoursHHMM(clampedHours),
    altitudeDeg: Number(altitudeDeg.toFixed(2)),
    azimuthDeg: Number(azimuthDeg.toFixed(2)),
    worldBearingDeg: Number(worldBearingDeg.toFixed(2)),
    worldDir,
    solarNoonHours: Number((solarNoonMin / 60).toFixed(3)),
    sunriseHours: sunriseHours !== null ? Number(sunriseHours.toFixed(3)) : null,
    sunsetHours: sunsetHours !== null ? Number(sunsetHours.toFixed(3)) : null,
    sunriseFormatted: formatHoursHHMM(sunriseHours),
    sunsetFormatted: formatHoursHHMM(sunsetHours),
    isDaylight: altitudeDeg > 0,
  };
}
