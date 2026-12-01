'use strict';

const defaults = Object.freeze({
  history: 'Ιστορία της Γορτυνίας',
  villages: 'Χωριά και οικισμοί',
  memories: 'Ιστορίες και αναμνήσεις',
  literature: 'Διηγήματα και λογοτεχνία',
  essays: 'Δοκίμια',
  articles: 'Άρθρα',
  folklore: 'Λαογραφία και πολιτισμός',
  people: 'Ιστορικές προσωπικότητες',
  archive: 'Ιστορικό αρχείο',
  census: 'Απογραφές και εκλογικοί κατάλογοι',
  places: 'Τοπωνύμια και μετονομασίες',
  dictionary: 'Γορτυνιακό λεξικό',
  photos: 'Ψηφιακή φωτοθήκη',
  testimonies: 'Βίντεο και προφορικές μαρτυρίες',
  map: 'Διαδραστικός ιστορικός χάρτης',
  bibliography: 'Βιβλιογραφία',
  today: 'Η Γορτυνία σήμερα',
});

const sections = Object.assign(Object.create(null), defaults);

const sectionGroups = [
  ['Ιστορία', ['history', 'people']],
  ['Χωριά και τόποι', ['villages', 'places', 'map']],
  ['Κείμενα και αφηγήσεις', ['memories', 'literature', 'essays']],
  ['Παράδοση και πολιτισμός', ['folklore', 'dictionary']],
  ['Αρχείο και πηγές', ['archive', 'census', 'photos', 'testimonies', 'bibliography']],
  ['Η Γορτυνία σήμερα', ['today', 'articles']],
];

const kinds = Object.freeze({
  research: 'Ιστορική έρευνα',
  document: 'Αρχειακό τεκμήριο',
  testimony: 'Προφορική μαρτυρία',
  tradition: 'Προφορική παράδοση',
  literature: 'Λογοτεχνία',
  essay: 'Δοκίμιο',
  article: 'Άρθρο',
  opinion: 'Άρθρο γνώμης',
  contemporary: 'Σύγχρονη καταγραφή',
});

const legacy = [
  ['historia', 'history', 'Ιστορική αναδρομή', 'research'],
  ['apografi', 'census', 'Η καταγραφή του Pouqueville', 'document'],
  ['apografi1834', 'census', 'Η απογραφή του 1834', 'document'],
  ['choria', 'villages', 'Χωριά της Γορτυνίας', 'research'],
  ['eklogikoi', 'census', 'Εκλογικοί κατάλογοι', 'document'],
  ['toponymia', 'places', 'Τοπωνύμια της Γορτυνίας', 'research'],
  ['dialektos', 'dictionary', 'Η τοπική διάλεκτος', 'research'],
  ['simera', 'today', 'Η Γορτυνία σήμερα', 'contemporary'],
  ['vivliografia', 'bibliography', 'Βιβλιογραφία και ιστορικές πηγές', 'research'],
];

module.exports = { sections, defaults, sectionGroups, kinds, legacy };

