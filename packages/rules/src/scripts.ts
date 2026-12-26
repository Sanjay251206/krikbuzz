export interface TeamScript {
  name: string;
  shortName: string;
  players: string[]; // 11 fictional players
  bowlers: number[]; // indices in players[] who bowl
}

export interface MatchScript {
  scriptId: number;
  teamA: TeamScript;
  teamB: TeamScript;
}

// Three fictional T20 fixtures with 11 players each
export const MATCH_SCRIPTS: MatchScript[] = [
  {
    scriptId: 0,
    teamA: {
      name: "Coastal Strikers",
      shortName: "CST",
      players: [
        "Arjun Nair",
        "Kabir Menon",
        "Rohan Shetty",
        "Vikram Rao",
        "Devansh Kulkarni",
        "Siddharth Joshi",
        "Pranav Iyer",
        "Karthik Subramanian",
        "Nikhil Verma",
        "Harshil Patel",
        "Tanmay Das",
      ],
      bowlers: [10, 9, 8, 7, 6],
    },
    teamB: {
      name: "Highland Knights",
      shortName: "HLK",
      players: [
        "Raghav Sharma",
        "Aarav Gill",
        "Ishaan Malhotra",
        "Zayn Siddiqui",
        "Kunal Bansal",
        "Manav Chopra",
        "Yashvardhan Singh",
        "Deepak Rawat",
        "Tushar Deshmukh",
        "Samarth Jain",
        "Farhan Qureshi",
      ],
      bowlers: [10, 9, 8, 7, 6],
    },
  },
  {
    scriptId: 1,
    teamA: {
      name: "Deccan Meteors",
      shortName: "DCM",
      players: [
        "Varun Reddy",
        "Surya Prasad",
        "Adarsh Naidu",
        "Ritesh Kumar",
        "Gaurav Tiwari",
        "Harsha Vardhan",
        "Mahesh Goud",
        "Chetan Bhat",
        "Akhil Chawla",
        "Shreyas Pawar",
        "Naveen Shetty",
      ],
      bowlers: [10, 9, 8, 7, 6],
    },
    teamB: {
      name: "Northern Falcons",
      shortName: "NTF",
      players: [
        "Aniket Kapoor",
        "Sohail Khan",
        "Dhairya Arora",
        "Piyush Mishra",
        "Lakshya Thakur",
        "Rishabh Saxena",
        "Bhuvan Saini",
        "Omkar Jadhav",
        "Parth Chauhan",
        "Vipul Rana",
        "Jatin Mehta",
      ],
      bowlers: [10, 9, 8, 7, 6],
    },
  },
  {
    scriptId: 2,
    teamA: {
      name: "Bayview Titans",
      shortName: "BVT",
      players: [
        "Meeran Ali",
        "Senthil Nathan",
        "Vasanth Kumar",
        "Darshan Hegde",
        "Rajan Pillai",
        "Ashwin Murthy",
        "Kishore Babu",
        "Suresh Krishnan",
        "Pavan Gowda",
        "Bala Sundar",
        "Naveed Raza",
      ],
      bowlers: [10, 9, 8, 7, 6],
    },
    teamB: {
      name: "Riverdale Royals",
      shortName: "RDR",
      players: [
        "Shubham Roy",
        "Kiran Das",
        "Tapan Ghosh",
        "Sourav Sen",
        "Mayank Bose",
        "Arpit Mondal",
        "Subir Chatterjee",
        "Riju Dutta",
        "Sanket Pal",
        "Chirag Banerjee",
        "Anirudh Saha",
      ],
      bowlers: [10, 9, 8, 7, 6],
    },
  },
];

export function getScriptForGame(gameNo: number): MatchScript {
  const idx = ((gameNo - 1) % MATCH_SCRIPTS.length + MATCH_SCRIPTS.length) % MATCH_SCRIPTS.length;
  return MATCH_SCRIPTS[idx];
}
