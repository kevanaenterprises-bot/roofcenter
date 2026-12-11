// The Dent Center Rental Agreement — wording transcribed from the company's paper form.
// Two obvious typos on the paper were corrected ("reponsible" → "responsible", "damamge" → "damage").
// Have the company's attorney approve any change to this text.

const TITLE = 'Rental Agreement';
const AGE_NOTICE = 'ABSOLUTELY NO DRIVERS UNDER 21 YEARS OF AGE';
const MIN_AGE = 21;

const TERMS = [
  {
    heading: 'Rental, Indemnity and Warranties.',
    text: 'This is a contract for rental of the Vehicle. We may repossess the Vehicle at your expense without notice to you, if the Vehicle is abandoned or used in violation of law or this Agreement. You agree to indemnify us, defend us and hold us harmless from all claims, liability, costs and attorney fees we incur resulting from or arising out of this rental and your use of the Vehicle.',
    bold: 'We make no warranties, express, implied or apparent, regarding the Vehicle, no warranty of merchantability and no warranty that the Vehicle is fit for a particular purpose.',
  },
  {
    heading: 'Responsibility for Damage or Loss; Reporting to Police; Responsibility for Toll and Traffic Violations.',
    text: 'You are responsible for all damage to, or loss or theft of, the Vehicle, including damage caused by weather, road conditions and acts of nature, whether or not you are at fault. You are responsible for the cost of repair, or the actual cash retail value of the Vehicle on the date of the loss if the Vehicle is not repairable or if we elect not to repair the Vehicle. You are also responsible for Loss of Use, Diminished Value, and our administrative expenses incurred processing the claim. You must report all accidents or incidents of theft and vandalism to us and the police as soon as you discover them. You are responsible for paying to the appropriate 3rd party all parking, traffic and toll violations, citations, fines, penalties, forfeitures, court costs, towing, and storage charges occurring during this rental. If you fail to pay the charging entities and we pay the charges on your behalf, you will reimburse us for all such costs and, in addition, pay us an administrative fee of $50 for each such charge.',
  },
  {
    heading: 'Your Property.',
    text: 'You release us, our agents and employees from all claims for loss of and damage to your personal property or that of another person, that we received, handled or stored, or that was left or carried in or on the Vehicle or in a service vehicle or in our offices, whether or not the loss or damage was caused by negligence or was otherwise our responsibility.',
  },
];

// Each coverage: accept / decline, confirmed with the renter's initials
const COVERAGES = [
  {
    key: 'cdw', name: 'Collision Damage Waiver (CDW)',
    accept: 'By initialing here you agree to purchase CDW. CDW does not cover all instances of damage to the Vehicle. There are exclusions.',
    decline: 'By initialing here you decline to purchase our CDW, and you agree to be responsible for all damage to or loss or theft of the Vehicle.',
  },
  {
    key: 'pai', name: 'Personal Accident Insurance (PAI)',
    intro: 'There are exclusions in the various insurance coverages. Please read the brochure carefully.',
    accept: 'By initialing here you agree to purchase PAI, a summary of the terms of which appears in a separate brochure that you acknowledge receiving.',
    decline: 'By initialing here you decline to purchase PAI.',
  },
  {
    key: 'pec', name: 'Personal Effects Coverage (PEC)',
    accept: 'By initialing here you agree to purchase PEC, a summary of the terms of which appears in a separate brochure that you acknowledge receiving.',
    decline: 'By initialing here you decline to purchase PEC.',
  },
  {
    key: 'sli', name: 'Supplemental Liability Insurance (SLI)',
    intro: 'By initialing below you agree to purchase or decline SLI and you acknowledge receiving a separate brochure that summarizes the terms of the SLI policy. SLI does not cover all risks. There may be exclusions for unauthorized or intoxicated drivers, no first party uninsured motorist coverage, no coverage for certain passengers in the Vehicle, and other exclusions. Please read the SLI brochure carefully.',
    accept: 'By initialing here you agree to purchase SLI.',
    decline: 'By initialing here you decline SLI. If you decline to purchase SLI, you agree to be responsible for all damage or injury you cause to others and their property.',
  },
];

const SIGN_STATEMENT = 'By signing below, you agree to all the terms and conditions of this Agreement, and you acknowledge that you have been given an opportunity to read it before being asked to sign. Your signature below allows us to process a separate credit/debit card voucher in your name for all amounts due to us.';
const INSURANCE_AUTH = 'I understand and approve The Dent Center to bill my insurance company for the provided rental car while my car is being repaired.';
const FUEL_LEVELS = ['E', '1/4', '1/2', '3/4', 'F'];
// Coverages the renter usually declines — pre-selected as DECLINED on the phone (the renter can still change them)
const DEFAULT_DECLINED = ['pai', 'pec', 'sli'];
// Fuel return policy, initialed by the renter. The service fee amount comes from Settings (blank = no amount stated).
function fuelPolicy(fee) {
  const amt = String(fee ?? '').replace(/[^0-9.]/g, '');
  const feeText = amt && Number(amt) > 0 ? `a refueling service fee of $${Number(amt).toFixed(2).replace(/\.00$/, '')}` : 'a refueling service fee';
  return `FUEL: The Vehicle is delivered with the fuel level shown above. You agree to return the Vehicle with at least the same amount of fuel. If the Vehicle is returned with less fuel than it was delivered with, you will be charged for the fuel needed to refill it to the delivered level at the current local price per gallon, plus ${feeText}.`;
}

module.exports = { TITLE, AGE_NOTICE, MIN_AGE, TERMS, COVERAGES, SIGN_STATEMENT, INSURANCE_AUTH, FUEL_LEVELS, DEFAULT_DECLINED, fuelPolicy };
