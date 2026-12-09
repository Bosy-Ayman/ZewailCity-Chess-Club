// Static fallback content for the History page's Hall of Fame & Winners and
// High Board History sections. These records were migrated into the database
// (server/clubHistorySeed.js → ClubHistoryRecord) and the page now renders
// /api/club-history data; these defaults keep the page identical while the
// request is loading or if the API is unreachable. Shapes match the API exactly.
export const DEFAULT_HALL_WINNERS = [
  { stableId: "winner-abdelrahman-mohamed", name: "Abdelrahman Mohamed", role: "Grand Champion & Former VP", desc: "🥇 KQ IV 2026 • 🥇 Esports 2026 • 🥇 Ramadan 2025 | 🥈 Fall KO 2025 • 🥈 Teams (Gambling)", image: "/Winners/AbdelrahmanMohamed.png", trophies: "3x 🥇 • 2x 🥈 • 0x 🥉", category: "boys" },
  { stableId: "winner-bosy-ayman", name: "Bosy Ayman", role: "President (24-26) & Inter-Uni Champion", desc: "🥇 1st Place AAST University Championship (Girls) • 🥇 1st Place Nile University Championship (Girls)", image: "/Winners/BosyAyman.png", trophies: "2x 🥇 • 0x 🥈 • 0x 🥉", category: "girls" },
  { stableId: "winner-haneen-yasser", name: "Haneen Yasser", role: "Inter-Uni Double Finalist", desc: "🏅 4th Place Nile University Championship (Girls) • 🏅 6th Place AAST University Championship (Girls)", image: "/Winners/HaneenYasser.png", trophies: "🏅 4th Place (Nile) • 🏅 6th Place (AAST)", category: "girls" },
  { stableId: "winner-salma-ashraf", name: "Salma Ashraf", role: "Inter-Uni Finalist (Girls)", desc: "🏅 4th Place AAST University Championship (Girls)", image: "/Winners/SalmaAshraf.jpg", trophies: "🏅 4th Place Inter-Uni Finalist (AAST)", category: "girls" },
  { stableId: "winner-ahmed-elkodariy", name: "Ahmed Elkodariy", role: "President (26-27) & Campus Champion", desc: "🥇 Fall 2025 Knockout Champion • 🥇 Teams Championship (Knights)", image: "/Winners/AhmedElkodariy.PNG", trophies: "2x 🥇 • 0x 🥈 • 0x 🥉", category: "boys" },
  { stableId: "winner-mohamed-ezz", name: "Mohamed Ezz", role: "King's Quest Multi-Champion", desc: "🥇 King's Quest I Champion • 🥇 King's Quest II Champion", image: "/Winners/MohamedEzz.jpg", trophies: "2x 🥇 • 0x 🥈 • 0x 🥉", category: "boys" },
  { stableId: "winner-omar-ezz", name: "Omar Ezz", role: "Head of Training & Ramadan Champion", desc: "🥇 Ramadan Knockout 2026 Champion • 🥇 Teams Championship (Knights)", image: "/Winners/OmarEzz.jpg", trophies: "2x 🥇 • 0x 🥈 • 0x 🥉", category: "boys" },
  { stableId: "winner-omar-hafez", name: "Omar Hafez", role: "Vice President & Tactics Specialist", desc: "🥇 Teams Championship (Knights) • 🥈 Ramadan 2026 Runner-up • 🥉 Esports 2026 3rd Place", image: "/Winners/OmarHafez.jpeg", trophies: "1x 🥇 • 1x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-mazen-allam", name: "Mazen Allam", role: "Grand Finalist & Rapid Contender", desc: "🥈 King's Quest I Runner-up • 🥈 King's Quest II Runner-up • 🥈 Ramadan 2025 Runner-up", image: "/Winners/MazenAllam.png", trophies: "0x 🥇 • 3x 🥈 • 0x 🥉", category: "boys" },
  { stableId: "winner-abdelwahab-hamdi", name: "Abdelwahab Hamdi", role: "Podium Master & Swiss Contender", desc: "🥈 King's Quest IV Runner-up • 🥉 Ramadan 2026 3rd Place", image: "/Winners/AbdelwahabHamdi.jpg", trophies: "0x 🥇 • 1x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-mohamed-eslam", name: "Mohamed Eslam", role: "Swiss & Teams Contender", desc: "🥉 King's Quest IV 3rd Place • 🥈 Teams Championship (Gambling)", image: "/Winners/MohamedEslam.png", trophies: "0x 🥇 • 1x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-raphael-rozier", name: "Raphael Robier", role: "Head of PR & Inter-Uni Representative", desc: "🏅 5th Place AAST University Championship (Boys)", image: "/Winners/RaphaelRobier.png", trophies: "🏅 Inter-Uni Honor Finalist", category: "boys" },
  { stableId: "winner-abdelrahman-mane3", name: "Abdelrahman Mane3", role: "Teams & Rapid Finalist", desc: "🥉 Ramadan 2025 3rd Place • 🥈 Teams Championship (Gambling)", image: "/Winners/AbdelrahmanMane3.png", trophies: "0x 🥇 • 1x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-youssef-yasser", name: "Youssef Yasser", role: "Teams Championship Bronze", desc: "🥉 Teams Championship 3rd Place (Epsilon)", image: "/Winners/YoussefYasser.jpg", trophies: "0x 🥇 • 0x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-ahmed-emad", name: "Ahmed Emad", role: "Rapid Finalist", desc: "🥈 2021 Knockout Tournament Runner-up", image: "/Winners/AhmedEmad.png", trophies: "0x 🥇 • 1x 🥈 • 0x 🥉", category: "boys" },
  { stableId: "winner-noureldin-mohamed", name: "Noureldin Mohamed", role: "Classical Finalist", desc: "🥉 King's Quest I 3rd Place", image: "/Winners/NourEldinMohamed.jpg", trophies: "0x 🥇 • 0x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-amr-khaled", name: "Amr Khaled", role: "Teams Championship Bronze", desc: "🥉 Teams Championship 3rd Place (Epsilon)", image: "/Winners/AmrKhaled.jpg", trophies: "0x 🥇 • 0x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-noureldin-newer", name: "Noureldin Newer", role: "Teams Championship Bronze", desc: "🥉 Teams Championship 3rd Place (Epsilon)", image: "/Winners/NourEldinNewer.png", trophies: "0x 🥇 • 0x 🥈 • 1x 🥉", category: "boys" },
  { stableId: "winner-mazen-ayman", name: "Mazen Ayman", role: "Esports Arena Runner-up", desc: "🥈 Esports Blitz 2026 Runner-up", image: "/Winners/MazenAyman.jpg", trophies: "0x 🥇 • 1x 🥈 • 0x 🥉", category: "boys" }
];

export const DEFAULT_BOYS_PODIUM = {
  gold: {
    stableId: "podium-boys-gold",
    name: "Abdelrahman Mohamed",
    stats: "3 🥇 | 2 🥈 | 0 🥉",
    badge: "Grand Champion (KQ IV, Esports, Ramadan '25)",
    avatar: "/Winners/AbdelrahmanMohamed.png"
  },
  silver: {
    stableId: "podium-boys-silver",
    name: "Mohamed Ezz, Ahmed Elkodariy & Omar Ezz",
    firstName: "Mohamed Ezz",
    stats: "2 🥇 | 0 🥈 | 0 🥉 (Each)",
    badge: "Tied 2nd Place — 2x 🥇 Champions Each",
    avatar: "/Winners/MohamedEzz.jpg",
    tied: [
      { name: "Mohamed Ezz", avatar: "/Winners/MohamedEzz.jpg", badge: "KQ I & KQ II Champion" },
      { name: "Ahmed Elkodariy", avatar: "/Winners/AhmedElkodariy.PNG", badge: "Fall KO '25 & Teams Champion" },
      { name: "Omar Ezz", avatar: "/Winners/OmarEzz.jpg", badge: "Ramadan '26 & Teams Champion" }
    ]
  },
  bronze: {
    stableId: "podium-boys-bronze",
    name: "Omar Hafez",
    stats: "1 🥇 | 1 🥈 | 1 🥉",
    badge: "3rd Place (Triple Medalist)",
    avatar: "/Winners/OmarHafez.jpeg"
  }
};

export const DEFAULT_GIRLS_PODIUM = {
  gold: {
    stableId: "podium-girls-gold",
    name: "Bosy Ayman",
    stats: "2x 🥇 1st Place Inter-Uni (AAST & Nile)",
    badge: "Inter-University Champion",
    avatar: "/Winners/BosyAyman.png"
  },
  silver: {
    stableId: "podium-girls-silver",
    name: "Haneen Yasser",
    stats: "🏅 4th (Nile) & 6th (AAST) • High Board",
    badge: "Inter-Uni Double Finalist",
    avatar: "/Winners/HaneenYasser.png"
  },
  bronze: {
    stableId: "podium-girls-bronze",
    name: "Salma Ashraf",
    stats: "🏅 4th Place AAST Inter-Uni",
    badge: "AAST University Finalist",
    avatar: "/Winners/SalmaAshraf.jpg"
  }
};

// High Board history — one entry per academic year, newest first.
export const DEFAULT_HIGHBOARD_HISTORY = [
  {
    year: "2026/2027", isCurrent: true,
    members: [
      { name: "Ahmed Elkodariy", role: "President", major: "Business", batch: "'25", image: "/Winners/AhmedElkodariy.PNG" },
      { name: "Omar Hafez", role: "Vice President", major: "CIE", batch: "'25", image: "/Winners/OmarHafez.jpeg" },
      { name: "Omar Ezz", role: "Head of Training", major: "Nano", batch: "'25", image: "/Winners/OmarEzz.jpg" },
      { name: "Farah Ahmed", role: "Vice Head of Training", major: "Aerospace Engineering", batch: "'25" },
      { name: "Haneen Yasser", role: "Head of Multimedia", major: "NanoTech", batch: "'24", image: "/Winners/HaneenYasser.png" },
      { name: "Hend Ahmed Elfeky", role: "Vice Head of Multimedia", major: "Foundation Year", batch: "'26" },
      { name: "Raphael Robier", role: "Head of PR", major: "CSAI", batch: "'25", image: "/Winners/RaphaelRobier.png" },
      { name: "Alaa Ibrahim", role: "Head of Organization", image: "/Images/highboard/24-25/Alaa.png" },
      { name: "Salma Ashraf", role: "Vice Head of Organization", major: "SW", batch: "'25" },
      // Filled from registered accounts (clubRoles) — the original static data had
      // an "Unknown" placeholder for Head of HR and no vice-head entries at all.
      { name: "Mohamed Ghrabawy", role: "Head of HR", major: "Renewable Energy Engineering", batch: "'25" },
      { name: "Ahmed Khaled", role: "Vice Head of HR", major: "CCE", batch: "'25" }
    ]
  },
  {
    year: "2025/2026", isCurrent: false,
    members: [
      { name: "Bosy Ayman", role: "President", major: "CSAI", batch: "'22", image: "/Winners/BosyAyman.png" },
      { name: "Abdelrahman Mohamed", role: "Vice President", major: "CSAI", batch: "'23", image: "/Winners/AbdelrahmanMohamed.png" },
      { name: "Aml Ali", role: "Head of HR", major: "CSAI", batch: "'23", image: "/Images/highboard/24-25/Aml.png" },
      { name: "Momen Mahmoud", role: "Head of Training", major: "CSAI", batch: "'23", image: "/Images/highboard/24-25/Momen.png" },
      { name: "Rana Ahmed", role: "Head of Multimedia", major: "CSAI", batch: "'23", image: "/Images/highboard/24-25/Rana.jpg" },
      { name: "Alaa Ibrahim", role: "Head of Organization", major: "Environmental", batch: "'23", image: "/Images/highboard/24-25/Alaa.png" },
      { name: "Adham Elawady", role: "Head of PR", major: "CSAI", batch: "'22", image: "/Images/highboard/24-25/Adham.png" }
    ]
  },
  {
    year: "2024/2025", isCurrent: false,
    members: [
      { name: "Bosy Ayman", role: "President", major: "CSAI", batch: "'22", image: "/Winners/BosyAyman.png" },
      { name: "Abdelrahman Mohamed", role: "Vice President", major: "CSAI", batch: "'23", image: "/Winners/AbdelrahmanMohamed.png" },
      { name: "Aml Ali", role: "Head of HR", major: "CSAI", batch: "'23", image: "/Images/highboard/24-25/Aml.png" },
      { name: "Momen Mahmoud", role: "Head of Training", major: "CSAI", batch: "'23", image: "/Images/highboard/24-25/Momen.png" },
      { name: "Rana Ahmed", role: "Head of Multimedia", major: "CSAI", batch: "'23", image: "/Images/highboard/24-25/Rana.jpg" },
      { name: "Amr Yasser", role: "Head of Organization - Spring", major: "CSAI", batch: "'23", image: "/Images/highboard/24-25/AmrYasser.png" },
      { name: "Alaa Ibrahim", role: "Head of Organization - Fall", major: "Environmental", batch: "'23", image: "/Images/highboard/24-25/Alaa.png" },
      { name: "Adham Elawady", role: "Head of PR", major: "CSAI", batch: "'22", image: "/Images/highboard/24-25/Adham.png" }
    ]
  },
  {
    year: "2023/2024", isCurrent: false,
    members: [
      { name: "Thomas Emad", role: "President", major: "Physics", batch: "'21", image: "/Images/highboard/23-24/ThomasEmad.png" },
      { name: "Youssef Zanny", role: "Vice President", major: "Unknown", batch: "'21", image: "/Icons/unknown.png" },
      { name: "Elaf Ahmed", role: "Head of HR", major: "Biomedical Sciences (BMS)", batch: "'21", image: "/Images/highboard/23-24/ElafAhmed.jpg" },
      { name: "Amira Elhussainy", role: "Head of Training", major: "Nanotechnology (NanoTech)", batch: "'22", image: "/Images/highboard/23-24/AmiraElhussainy.jpg" },
      { name: "Mohamed Ahmed Ezz", role: "Head of Organization", major: "Physics", batch: "'21", image: "/Winners/MohamedEzz.jpg" }
    ]
  },
  {
    year: "2022/2023", isCurrent: false,
    members: [
      { name: "Mohamed Ebrahim", role: "President", major: "Aerospace Engineering", batch: "'20", image: "/Images/highboard/22-23/MohamedEbrahim.jpg" },
      { name: "Ahmed Fateen", role: "Vice President", major: "CIE", batch: "'19", image: "/Images/highboard/22-23/AhmedFateen.png" },
      { name: "Elaf Ahmed", role: "Head of HR", major: "Biomedical Sciences (BMS)", batch: "'21", image: "/Images/highboard/23-24/ElafAhmed.jpg" },
      { name: "Aly Faragallah", role: "Head of Marketing", major: "unknown", batch: "'21", image: "/Icons/unknown.png" },
      { name: "Sama Yousef", role: "Head of Organization", major: "Unknown", batch: "'20", image: "/Images/highboard/22-23/SamaYousef.jpg" }
    ]
  },
  {
    year: "2021/2022", isCurrent: false,
    members: [
      { name: "Mohamed Ebrahim", role: "President", major: "Aerospace Engineering", batch: "'20", image: "/Images/highboard/22-23/MohamedEbrahim.jpg" },
      { name: "Ahmed Fateen", role: "Vice President", major: "CIE", batch: "'19", image: "/Images/highboard/22-23/AhmedFateen.png" },
      { name: "Unknown", role: "Head of HR", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Training", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Organization", image: "/Icons/unknown.png" }
    ]
  },
  {
    year: "2020/2021", isCurrent: false,
    members: [
      { name: "Mohamed Adel", role: "President", major: "Physics", batch: "'18", image: "/Images/highboard/20-21/MohamedAdel.png" },
      { name: "Muhammed Alaa Eldin", role: "Vice President", major: "Physics", batch: "'18", image: "/Images/highboard/20-21/MuhammedAlaaEldin.jpg" },
      { name: "Aya Nageh", role: "Vice President", major: "Communications & Info (CIE)", batch: "'19", image: "/Images/highboard/20-21/AyaNageh.png" },
      { name: "Unknown", role: "Head of HR", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Training", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Organization", image: "/Icons/unknown.png" }
    ]
  },
  {
    year: "2019/2020", isCurrent: false,
    members: [
      { name: "Mohamed Adel", role: "President", major: "Physics", batch: "'18", image: "/Images/highboard/19-20/MohamedAdel.png" },
      { name: "Muhammed Alaa Eldin", role: "Vice President", major: "Physics", batch: "'18", image: "/Images/highboard/19-20/MuhammedAlaaEldin.jpg" },
      { name: "Aya Nageh", role: "Vice President", major: "Communications & Info (CIE)", batch: "'19", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of HR", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Training", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Organization", image: "/Icons/unknown.png" }
    ]
  },
  {
    year: "2018/2019", isCurrent: false,
    members: [
      { name: "Unknown", role: "President", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Vice President", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Vice President", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of HR", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Training", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Organization", image: "/Icons/unknown.png" }
    ]
  },
  {
    year: "2017/2018", isCurrent: false,
    members: [
      { name: "Unknown", role: "President", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Vice President", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Vice President", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of HR", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Training", image: "/Icons/unknown.png" },
      { name: "Unknown", role: "Head of Organization", image: "/Icons/unknown.png" }
    ]
  }
];
