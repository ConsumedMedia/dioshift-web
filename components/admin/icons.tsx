import { Icon } from "@/components/icons";

/** Admin navigation and action icons, in the site's 24px stroke style. */
export const adminIcons = {
  overview: (
    <Icon>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </Icon>
  ),
  clients: (
    <Icon>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
      <path d="M15.5 4.9a3.2 3.2 0 0 1 0 6.2M17.5 14.7c1.9.6 3.1 2.3 3.5 4.8" />
    </Icon>
  ),
  messages: (
    <Icon>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </Icon>
  ),
  admins: (
    <Icon>
      <path d="M12 3 4.5 6v5.5c0 4.4 3.1 8 7.5 9.5 4.4-1.5 7.5-5.1 7.5-9.5V6L12 3Z" />
      <circle cx="12" cy="10.5" r="2.2" />
      <path d="M8.5 16c.7-1.6 2-2.4 3.5-2.4s2.8.8 3.5 2.4" />
    </Icon>
  ),
  teams: (
    <Icon>
      <circle cx="12" cy="7.5" r="2.6" />
      <circle cx="5.5" cy="10" r="2.1" />
      <circle cx="18.5" cy="10" r="2.1" />
      <path d="M7.5 19.5c.4-3 2.3-4.8 4.5-4.8s4.1 1.8 4.5 4.8" />
      <path d="M2.5 18.5c.3-2 1.4-3.3 3-3.6M21.5 18.5c-.3-2-1.4-3.3-3-3.6" />
    </Icon>
  ),
  account: (
    <Icon>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="10" r="2.8" />
      <path d="M6.8 18.2c1-2.1 2.9-3.3 5.2-3.3s4.2 1.2 5.2 3.3" />
    </Icon>
  ),
  sell: (
    <Icon>
      <path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L11.6 6.7" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1.5-1.5" />
    </Icon>
  ),
  share: (
    <Icon>
      <path d="M12 3.5v11M8 7.5l4-4 4 4" />
      <path d="M6 11.5H5.5A1.5 1.5 0 0 0 4 13v6a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-6a1.5 1.5 0 0 0-1.5-1.5H18" />
    </Icon>
  ),
  signOut: (
    <Icon>
      <path d="M14 4h3.5A1.5 1.5 0 0 1 19 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14" />
      <path d="M10 8l-4 4 4 4M6 12h9" />
    </Icon>
  ),
  back: (
    <Icon>
      <path d="M15 5l-7 7 7 7" />
    </Icon>
  ),
  download: (
    <Icon>
      <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4.5 19.5h15" />
    </Icon>
  ),
  search: (
    <Icon>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </Icon>
  ),
  check: (
    <Icon>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Icon>
  ),
  chevron: (
    <Icon>
      <path d="m9 5 7 7-7 7" />
    </Icon>
  ),
  external: (
    <Icon>
      <path d="M14 4.5h5.5V10M19.5 4.5 11 13" />
      <path d="M17 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1H10" />
    </Icon>
  ),
  warning: (
    <Icon>
      <path d="M12 4 2.8 19.5h18.4L12 4Z" />
      <path d="M12 10v4.2M12 17.1v.1" />
    </Icon>
  ),
  expand: (
    <Icon>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  ),
  copy: (
    <Icon>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
    </Icon>
  ),
  close: (
    <Icon>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  ),
  phone: (
    <Icon>
      <path d="M8.2 4.5H5.6a1.1 1.1 0 0 0-1.1 1.2c.6 7.4 6.4 13.2 13.8 13.8a1.1 1.1 0 0 0 1.2-1.1v-2.6a1 1 0 0 0-.8-1l-3-.7a1 1 0 0 0-1 .3l-1.3 1.4a11 11 0 0 1-5.4-5.4l1.4-1.3a1 1 0 0 0 .3-1l-.7-3a1 1 0 0 0-1-.8Z" />
    </Icon>
  ),
  mail: (
    <Icon>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </Icon>
  ),
  quickView: (
    <Icon>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M14 4.5v15M16.5 8.5h1.5M16.5 11.5h1.5" />
    </Icon>
  ),
};
