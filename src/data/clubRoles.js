// The club's open roles, in one place: the Club Roles page renders them, and the helper bot
// answers "what are the open roles" from the same list so the two can never disagree.
const CLUB_ROLES = [
    {
      id: "hr",
      department: "Human Resources",
      icon: "👥",
      title: "HR Member",
      desc: "Manage club members, coordinate department communication, oversee recruitment, and organize internal team-building initiatives.",
      image: "/Images/Positions/HR.jpg",
      path: "/apply/hr",
      perks: ["Leadership Experience", "Campus Network", "Recruitment Management"]
    },
    {
      id: "pr",
      department: "Public Relations",
      icon: "📢",
      title: "PR Member",
      desc: "Drive campus outreach, secure corporate sponsorships, lead media communications, and forge strategic partnerships across universities.",
      image: "/Images/Positions/pr.jpg",
      path: "/apply/pr",
      perks: ["Sponsorship Outreach", "Media Relations", "Public Speaking & Networking"]
    },
    {
      id: "oc",
      department: "Tournament Organizing Committee",
      icon: "♟️",
      title: "OC Member",
      desc: "Plan and execute flagship chess championships, manage clocks and bracket boards, and ensure professional FIDE-standard fair play.",
      image: "/Images/Positions/arbiter.jpeg",
      path: "/apply/oc-member",
      perks: ["Arbiter Certification", "Event Management", "Tournament Directing"]
    },
    {
      id: "media",
      department: "Multimedia & Design",
      icon: "🎨",
      title: "Media Member",
      desc: "Produce visual branding, photography, video highlight reels, and creative social media campaigns for club tournaments.",
      image: "/Images/Positions/media.jpeg",
      path: "/apply/multimedia",
      perks: ["Design Portfolio", "Content Production", "Brand Identity"]
    },
    {
      id: "trainer",
      department: "Training & Masterclasses",
      icon: "🧠",
      title: "Trainer Member",
      desc: "Analyze master games, prepare opening and endgame lecture materials, and conduct live group coaching for club members.",
      image: "/Images/Positions/trainer.jpg",
      path: "/apply/trainer",
      perks: ["Tactical Mastery", "Coaching Experience", "Grandmaster Curriculum"]
    },
    {
      id: "trainee",
      department: "Trainee Development Pathway",
      icon: "🌱",
      title: "Trainee Member",
      desc: "Develop your chess tactical foundations from scratch through structured training sessions, puzzle challenges, and friendly scrims.",
      image: "/Images/Positions/trainee2.jpg",
      path: "/apply/trainee",
      perks: ["Personal Mentorship", "Weekly Tournaments", "Structured Roadmap"]
    },
    {
      id: "dev",
      department: "Software Development",
      icon: "💻",
      title: "Software Developer",
      desc: "Build and maintain the ZC Chess Club official platform, pairing algorithms, live arenas, leaderboards, and interactive chess tools.",
      image: "/Images/Positions/software_dev.jpg",
      path: "/apply/software-development",
      perks: ["Full-Stack Experience", "React & Node.js Projects", "Official Club Contributor"]
    },
  ];

export default CLUB_ROLES;
