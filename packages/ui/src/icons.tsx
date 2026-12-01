import type { ReactElement, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

const svg = (props: IconProps, children: ReactElement | ReactElement[]) => (
  <svg
    width={20}
    height={20}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...props}
  >
    {children}
  </svg>
);

/** Simple line icons. Decorative: put the meaning in nearby text. */
export const Icon = {
  cart: (p: IconProps = {}) =>
    svg(p, [
      <path key="a" d="M3 4h2l2.4 11h10.2L20 8H6.2" />,
      <circle key="b" cx="9" cy="19.5" r="1.2" />,
      <circle key="c" cx="17" cy="19.5" r="1.2" />,
    ]),
  search: (p: IconProps = {}) =>
    svg(p, [
      <circle key="a" cx="11" cy="11" r="6.5" />,
      <path key="b" d="m16 16 4.5 4.5" />,
    ]),
  pin: (p: IconProps = {}) =>
    svg(p, [
      <path
        key="a"
        d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z"
      />,
      <circle key="b" cx="12" cy="9.5" r="2.5" />,
    ]),
  user: (p: IconProps = {}) =>
    svg(p, [
      <circle key="a" cx="12" cy="8" r="3.8" />,
      <path key="b" d="M4.5 20c.8-4 3.7-6 7.5-6s6.7 2 7.5 6" />,
    ]),
  plus: (p: IconProps = {}) => svg(p, <path d="M12 5v14M5 12h14" />),
  minus: (p: IconProps = {}) => svg(p, <path d="M5 12h14" />),
  check: (p: IconProps = {}) => svg(p, <path d="m5 12.5 4.5 4.5L19 7.5" />),
  close: (p: IconProps = {}) => svg(p, <path d="m6 6 12 12M18 6 6 18" />),
  chevronDown: (p: IconProps = {}) => svg(p, <path d="m6 9 6 6 6-6" />),
  box: (p: IconProps = {}) =>
    svg(p, [
      <path key="a" d="m3.5 7.5 8.5-4.5 8.5 4.5v9L12 21l-8.5-4.5z" />,
      <path key="b" d="m3.5 7.5 8.5 4.5 8.5-4.5M12 12v9" />,
    ]),
  truck: (p: IconProps = {}) =>
    svg(p, [
      <path key="a" d="M2.5 6h11v10h-11zM13.5 9.5h4l3 3.5v3h-7" />,
      <circle key="b" cx="7" cy="17.5" r="1.8" />,
      <circle key="c" cx="17" cy="17.5" r="1.8" />,
    ]),
  shield: (p: IconProps = {}) =>
    svg(p, [
      <path
        key="a"
        d="M12 3 4.5 6v5.5c0 4.5 3 8 7.5 9.5 4.5-1.5 7.5-5 7.5-9.5V6z"
      />,
      <path key="b" d="m9 12 2.2 2.2L15.5 10" />,
    ]),
  clock: (p: IconProps = {}) =>
    svg(p, [
      <circle key="a" cx="12" cy="12" r="8.5" />,
      <path key="b" d="M12 7.5V12l3 2" />,
    ]),
  menu: (p: IconProps = {}) => svg(p, <path d="M4 7h16M4 12h16M4 17h16" />),
  home: (p: IconProps = {}) =>
    svg(
      p,
      <path d="m4 11 8-7 8 7v8.5a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />,
    ),
  list: (p: IconProps = {}) =>
    svg(
      p,
      <path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20M4 6.5h.01M4 12h.01M4 17.5h.01" />,
    ),
  tag: (p: IconProps = {}) =>
    svg(p, [
      <path key="a" d="M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8-9 9z" />,
      <circle key="b" cx="8" cy="8" r="1.2" />,
    ]),
};
