import type { EngagementType } from "@/domain/models";

/** All names, numbers, addresses and tax identifiers below are synthetic. */

export interface MemberSeed {
  code: string;
  name: string;
  department: string | null;
  jobProfile: string;
  reportsTo: string | null;
  email: string;
  engagement?: EngagementType;
  resigned?: true;
  affiliation?: string;
}

export interface EsslSeed {
  code: string;
  name: string;
  /** Team member whose mobile number the device holds. */
  mobileOf?: string;
  department?: string;
  hrReference?: string;
  inactive?: true;
  verified?: string;
  /** One candidate is a suggestion; two or more are a conflict. */
  candidates?: string[];
}

export const SUNRISE_TEAM: MemberSeed[] = [
  {
    code: "TM-270",
    name: "Vikram Malhotra",
    department: "Administration",
    jobProfile: "General Manager",
    reportsTo: null,
    email: "vikram.malhotra",
  },
  {
    code: "TM-271",
    name: "Nandini Rao",
    department: "Finance",
    jobProfile: "Finance Manager",
    reportsTo: "TM-270",
    email: "nandini.rao",
  },
  {
    code: "TM-272",
    name: "Harish Bhat",
    department: "Operations",
    jobProfile: "Operations Manager",
    reportsTo: "TM-270",
    email: "harish.bhat",
  },
  {
    code: "TM-273",
    name: "Shalini Gupta",
    department: "Sales",
    jobProfile: "Sales Manager",
    reportsTo: "TM-270",
    email: "shalini.gupta",
  },
  {
    code: "TM-274",
    name: "Mohammed Irfan",
    department: "Kitchen",
    jobProfile: "Executive Chef",
    reportsTo: "TM-272",
    email: "mohammed.irfan",
  },
  {
    code: "TM-287",
    name: "Ramesh Kumar",
    department: "Sales",
    jobProfile: "Sales Executive",
    reportsTo: "TM-273",
    email: "ramesh.kumar",
  },
  {
    code: "TM-288",
    name: "Priya Sharma",
    department: "Finance",
    jobProfile: "Accounts Executive",
    reportsTo: "TM-271",
    email: "priya.sharma",
  },
  {
    code: "TM-289",
    name: "Suresh Kumar",
    department: "Operations",
    jobProfile: "Shift Supervisor",
    reportsTo: "TM-272",
    email: "suresh.kumar",
  },
  {
    code: "TM-290",
    name: "Sandeep Kumar",
    department: "Administration",
    jobProfile: "Office Administrator",
    reportsTo: "TM-270",
    email: "sandeep.kumar",
  },
  {
    code: "TM-291",
    name: "Rajesh Verma",
    department: null,
    jobProfile: "Partner Technician",
    reportsTo: "TM-272",
    email: "rajesh.verma",
    engagement: "External Partner Representative",
    affiliation: "CP-PLUS",
  },
  {
    code: "TM-292",
    name: "Karthik Nair",
    department: "Front Office",
    jobProfile: "Front Office Associate",
    reportsTo: "TM-272",
    email: "karthik.nair",
  },
  {
    code: "TM-293",
    name: "Karthika Nair",
    department: "Front Office",
    jobProfile: "Guest Relations Executive",
    reportsTo: "TM-272",
    email: "karthika.nair",
  },
  {
    code: "TM-294",
    name: "Deepak Joshi",
    department: "Finance",
    jobProfile: "Accounts Assistant",
    reportsTo: "TM-271",
    email: "accounts.desk",
    resigned: true,
  },
  // Uses the mailbox released by TM-294: same email, different person (BR-17).
  {
    code: "TM-295",
    name: "Farah Khan",
    department: "Finance",
    jobProfile: "Accounts Assistant",
    reportsTo: "TM-271",
    email: "accounts.desk",
  },
  {
    code: "TM-296",
    name: "Anil Deshpande",
    department: "Administration",
    jobProfile: "Revenue Consultant",
    reportsTo: "TM-270",
    email: "anil.deshpande",
    engagement: "Consultant",
  },
  {
    code: "TM-297",
    name: "Gopal Yadav",
    department: "Engineering",
    jobProfile: "Electrical Contractor",
    reportsTo: "TM-272",
    email: "gopal.yadav",
    engagement: "Contractor",
  },
  {
    code: "TM-298",
    name: "Lata Pillai",
    department: "Housekeeping",
    jobProfile: "Housekeeping Supervisor",
    reportsTo: "TM-272",
    email: "lata.pillai",
  },
  {
    code: "TM-299",
    name: "Imran Sheikh",
    department: "Kitchen",
    jobProfile: "Sous Chef",
    reportsTo: "TM-274",
    email: "imran.sheikh",
  },
  {
    code: "TM-300",
    name: "Sunita Devi",
    department: "Housekeeping",
    jobProfile: "Room Attendant",
    reportsTo: "TM-298",
    email: "sunita.devi",
  },
  {
    code: "TM-301",
    name: "Arjun Reddy",
    department: "Engineering",
    jobProfile: "Maintenance Engineer",
    reportsTo: "TM-272",
    email: "arjun.reddy",
  },
  {
    code: "TM-302",
    name: "Meera Krishnan",
    department: "Sales",
    jobProfile: "Banquet Sales Executive",
    reportsTo: "TM-273",
    email: "meera.krishnan",
  },
  {
    code: "TM-303",
    name: "Joseph Fernandes",
    department: "Food and Beverage",
    jobProfile: "Restaurant Captain",
    reportsTo: "TM-272",
    email: "joseph.fernandes",
  },
];

/** Acceptance test group: exactly one record in each mapping status. */
export const SUNRISE_MAIN_OFFICE: EsslSeed[] = [
  {
    code: "00872",
    name: "R Kumar",
    mobileOf: "TM-287",
    department: "Sales",
    candidates: ["TM-287"],
  },
  {
    code: "00873",
    name: "Priya Sharma",
    mobileOf: "TM-288",
    department: "Finance",
    hrReference: "TM-288",
    verified: "TM-288",
  },
  { code: "00874", name: "S Kumar", candidates: ["TM-289", "TM-290"] },
  { code: "00875", name: "David" },
];

export const SUNRISE_ANNEXE: EsslSeed[] = [
  {
    code: "01001",
    name: "Mohammed Irfan",
    hrReference: "TM-274",
    department: "Kitchen",
    verified: "TM-274",
  },
  {
    code: "01002",
    name: "Imran Sheikh",
    hrReference: "TM-299",
    department: "Kitchen",
    verified: "TM-299",
  },
  {
    code: "01003",
    name: "Lata Pillai",
    hrReference: "TM-298",
    department: "Housekeeping",
    verified: "TM-298",
  },
  {
    code: "01004",
    name: "Sunita D",
    mobileOf: "TM-300",
    department: "Housekeeping",
    candidates: ["TM-300"],
  },
  { code: "01005", name: "J Fernandes", mobileOf: "TM-303", candidates: ["TM-303"] },
  { code: "01006", name: "K Nair", department: "Front Office", candidates: ["TM-292", "TM-293"] },
  // Reference and mobile number point to different people (BR-08).
  {
    code: "01007",
    name: "Meera Krishnan",
    hrReference: "TM-302",
    mobileOf: "TM-301",
    department: "Sales",
    candidates: ["TM-302", "TM-301"],
  },
  {
    code: "01008",
    name: "Deepak Joshi",
    hrReference: "TM-294",
    department: "Finance",
    inactive: true,
    verified: "TM-294",
  },
  {
    code: "01009",
    name: "Farah Khan",
    hrReference: "TM-295",
    department: "Finance",
    verified: "TM-295",
  },
  { code: "01010", name: "Night Security 2" },
];

export const COASTAL_TEAM: MemberSeed[] = [
  {
    code: "TM-101",
    name: "Lakshmi Menon",
    department: "Front Office",
    jobProfile: "Front Office Manager",
    reportsTo: "TM-102",
    email: "lakshmi.menon",
  },
  {
    code: "TM-102",
    name: "Thomas Mathew",
    department: "Administration",
    jobProfile: "Resort Manager",
    reportsTo: null,
    email: "thomas.mathew",
  },
  {
    code: "TM-103",
    name: "Bindu Varghese",
    department: "Finance",
    jobProfile: "Accountant",
    reportsTo: "TM-102",
    email: "bindu.varghese",
  },
  {
    code: "TM-104",
    name: "Ashok Shetty",
    department: "Kitchen",
    jobProfile: "Head Chef",
    reportsTo: "TM-102",
    email: "ashok.shetty",
  },
  {
    code: "TM-105",
    name: "Reshma D'Souza",
    department: "Sales",
    jobProfile: "Sales Executive",
    reportsTo: "TM-102",
    email: "reshma.dsouza",
  },
  {
    code: "TM-106",
    name: "Prakash Hegde",
    department: "Engineering",
    jobProfile: "Maintenance Lead",
    reportsTo: "TM-102",
    email: "prakash.hegde",
  },
  {
    code: "TM-107",
    name: "Anita Kamath",
    department: "Housekeeping",
    jobProfile: "Housekeeping Supervisor",
    reportsTo: "TM-101",
    email: "anita.kamath",
  },
  // Same membership ID as a Sunrise employee, different person and tenant.
  {
    code: "TM-287",
    name: "Naveen Poojary",
    department: "Operations",
    jobProfile: "Boat Operations Lead",
    reportsTo: "TM-102",
    email: "naveen.poojary",
  },
];

export const COASTAL_RECEPTION: EsslSeed[] = [
  {
    code: "00872",
    name: "Lakshmi Menon",
    hrReference: "TM-101",
    department: "Front Office",
    verified: "TM-101",
  },
  {
    code: "00873",
    name: "A Shetty",
    mobileOf: "TM-104",
    department: "Kitchen",
    candidates: ["TM-104"],
  },
  {
    code: "00874",
    name: "Bindu Varghese",
    hrReference: "TM-103",
    department: "Finance",
    verified: "TM-103",
  },
  { code: "00880", name: "Pool Attendant" },
];

export interface OrganisationSeed {
  name: string;
  city: string;
  contact: string;
  role: string;
  /** Known to Business Contacts but not yet registered as an entity. */
  unregistered?: true;
}

export const SUNRISE_ORGANISATIONS: OrganisationSeed[] = [
  {
    name: "ABC Industries Pvt Ltd",
    city: "Pune",
    contact: "Manoj Kulkarni",
    role: "Purchase Head",
  },
  { name: "Sunrise Enterprises", city: "Mumbai", contact: "Kavita Shah", role: "Proprietor" },
  {
    name: "Delta Engineering",
    city: "Coimbatore",
    contact: "Senthil Murugan",
    role: "Service Manager",
  },
  { name: "Sri Sai Enterprises", city: "Hyderabad", contact: "Venkat Rao", role: "Partner" },
  { name: "CP-PLUS", city: "Noida", contact: "Rohit Bansal", role: "Partner Manager" },
  {
    name: "Greenleaf Agro Foods",
    city: "Nashik",
    contact: "Pooja Patil",
    role: "Key Account Manager",
  },
  {
    name: "Bluewave Laundry Services",
    city: "Mumbai",
    contact: "Salim Ansari",
    role: "Operations Head",
  },
  {
    name: "Orchid Linen Works",
    city: "Tiruppur",
    contact: "Revathi Subramanian",
    role: "Export Manager",
  },
  { name: "Metro Travels", city: "Bengaluru", contact: "Kiran Gowda", role: "Fleet Coordinator" },
  { name: "Shree Ganesh Caterers", city: "Pune", contact: "Sachin Jadhav", role: "Owner" },
  {
    name: "Horizon Event Planners",
    city: "Mumbai",
    contact: "Tanya Mehra",
    role: "Event Director",
  },
  {
    name: "Apex Fire Safety",
    city: "Ahmedabad",
    contact: "Jignesh Patel",
    role: "Compliance Lead",
  },
  { name: "Lotus Interiors", city: "Jaipur", contact: "Ritu Agarwal", role: "Design Lead" },
  { name: "Royal Spice Traders", city: "Kochi", contact: "George Kurian", role: "Sales Manager" },
  {
    name: "Silverline Elevators",
    city: "Chennai",
    contact: "Divya Raman",
    role: "Contracts Manager",
    unregistered: true,
  },
];

export const COASTAL_ORGANISATIONS: OrganisationSeed[] = [
  { name: "Malabar Seafoods", city: "Kozhikode", contact: "Shaji Nambiar", role: "Owner" },
  { name: "Udupi Dairy Products", city: "Udupi", contact: "Ganesh Bhat", role: "Distributor" },
  { name: "Coral Dive Academy", city: "Karwar", contact: "Melvin Pinto", role: "Lead Instructor" },
  {
    name: "Westcoast Boat Services",
    city: "Mangaluru",
    contact: "Yogesh Salian",
    role: "Service Head",
  },
  {
    name: "Palm Grove Nursery",
    city: "Goa",
    contact: "Celine Rodrigues",
    role: "Manager",
    unregistered: true,
  },
];
