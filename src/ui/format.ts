const dkkFmt = new Intl.NumberFormat('da-DK', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const kwhFmt = new Intl.NumberFormat('da-DK', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

const intFmt = new Intl.NumberFormat('da-DK', {
  maximumFractionDigits: 0,
});

export function fmtNumber2(value: number): string {
  return dkkFmt.format(value);
}

export function fmtDkk(value: number): string {
  return `${dkkFmt.format(value)} kr.`;
}

export function fmtDkkPerKwh(value: number): string {
  return `${dkkFmt.format(value)} kr./kWh`;
}

export function fmtOrePerKwh(valueDkk: number): string {
  return `${dkkFmt.format(valueDkk * 100)} øre`;
}

export function fmtKwh(value: number): string {
  return `${kwhFmt.format(value)} kWh`;
}

export function fmtWatts(value: number): string {
  return `${intFmt.format(value)} W`;
}
