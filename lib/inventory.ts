/**
 * Where Dioshift ads can run. Shown in the "Where your ad runs" section on
 * the homepage. Edit the labels and descriptions here. Each `icon` picks one
 * of the simple custom SVGs in components/home/WhereYourAdRuns.tsx.
 *
 * Network and app names are examples only, never a promise of placement.
 * Anywhere they appear, keep PLACEMENT_NOTE (or similar wording) nearby.
 * Text names only. No network or app logos.
 */

export type ContentCategoryIcon = "sports" | "news" | "movies" | "channels";
export type DeviceIcon = "smart-tv" | "stick" | "box" | "puck";

export type ContentCategory = {
  id: string;
  title: string;
  description: string;
  icon: ContentCategoryIcon;
};

export type Device = {
  id: string;
  name: string;
  icon: DeviceIcon;
};

export const contentCategories: ContentCategory[] = [
  {
    id: "live-sports",
    title: "Live sports",
    description:
      "NFL, college football, NBA, MLB and NHL games, in the breaks when the whole family is watching. On apps like ESPN, Fox Sports, Peacock, Paramount+ and Fubo.",
    icon: "sports",
  },
  {
    id: "news",
    title: "News",
    description:
      "Local and national news people check every day, on channels like CNN, Fox News, CBS News and NBC News.",
    icon: "news",
  },
  {
    id: "network-shows",
    title: "Network shows",
    description:
      "Primetime series, reality and the reruns people never get tired of, from networks like CBS, NBC, Fox, HGTV, A&E and Discovery. Watched on Hulu, Peacock, Paramount+ and Sling.",
    icon: "movies",
  },
  {
    id: "free-live-tv",
    title: "Free live TV",
    description:
      "Hundreds of live channels on Pluto TV, Tubi, Samsung TV Plus and The Roku Channel. Free to watch, so the ad breaks run all day.",
    icon: "channels",
  },
];

/** A few of the apps and channels an ad can run on. Examples, not a promise. */
export const exampleChannels: string[] = [
  "Hulu",
  "Peacock",
  "Paramount+",
  "ESPN",
  "Fox Sports",
  "CNN",
  "Fox News",
  "CBS",
  "NBC",
  "HGTV",
  "Discovery",
  "Sling",
  "Fubo",
  "Tubi",
  "Pluto TV",
  "Samsung TV Plus",
  "The Roku Channel",
];

/** The caveat that goes anywhere network or app names appear. */
export const PLACEMENT_NOTE =
  "Channels listed are examples. Your ad is placed where your audience is watching, so exact apps and channels vary by campaign and availability.";

export const devices: Device[] = [
  { id: "smart-tvs", name: "Smart TVs", icon: "smart-tv" },
  { id: "roku", name: "Roku", icon: "box" },
  { id: "fire-tv", name: "Fire TV", icon: "stick" },
  { id: "apple-tv", name: "Apple TV", icon: "puck" },
];
