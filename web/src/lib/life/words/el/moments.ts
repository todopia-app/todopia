import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'el'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Όλη η κοιλάδα', how: 'Όλες οι συνήθειες σε μία μέρα, τουλάχιστον τρεις' },
      daydreamer: { name: 'Στα σύννεφα', how: 'Καρφίτσωσε πέντε πράγματα στον πίνακα' },
      'eyes-open': { name: 'Μάτια ανοιχτά', how: 'Γράψε δέκα έξοδα' },
      'quiet-wallet': { name: 'Ήσυχο πορτοφόλι', how: 'Τρεις μέρες σερί χωρίς έξοδα' },
      'first-pot': { name: 'Πρώτη γλάστρα', how: 'Κάνε μια συνήθεια για πρώτη φορά' },
      uphill: { name: 'Στα μισά του δρόμου', how: 'Φτάσε στη μέση ενός στόχου' },
      'off-the-list': { name: 'Σβησμένα από τη λίστα', how: 'Τελείωσε δέκα δουλειές' },
      'soft-heart': { name: 'Τρυφερή καρδιά', how: 'Γράψε ένα ευχαριστώ, επτά διαφορετικές μέρες' },
      'long-letters': { name: 'Ολόκληρο γράμμα', how: 'Γράψε 150 λέξεις σε μία μέρα' },
      'inky-fingers': { name: 'Μελάνι στα δάχτυλα', how: 'Γράψε στο ημερολόγιο πέντε μέρες' },
      'slow-breath': { name: 'Βαθιά ανάσα', how: 'Πάρε ανάσες για ένα λεπτό, δέκα φορές' },
      'last-page': { name: 'Τελευταία σελίδα', how: 'Τελείωσε ένα βιβλίο' },
      bookish: { name: 'Βιβλιοφάγος', how: 'Τελείωσε οκτώ βιβλία' },
      'morning-person': { name: 'Με τα κοκόρια', how: 'Μια πρωινή συνήθεια πριν από τις εννιά' },
      'eight-glasses': { name: 'Οκτώ ποτήρια', how: 'Πιες οκτώ ποτήρια νερό σε μία μέρα' },
      'three-weeks': { name: 'Τρεις εβδομάδες', how: '21 μέρες σερί' },
      'a-hundred': { name: 'Εκατό', how: '100 μέρες σερί' },
      'full-shelf': { name: 'Γεμάτο ράφι', how: 'Τελείωσε 24 βιβλία' },
      harvest: { name: 'Στο τέρμα', how: 'Πέτυχε έναν στόχο' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'σελίδα', other: 'σελίδες' }),
      glasses: (count) => f.count(count, { one: 'ποτήρι', other: 'ποτήρια' }),
      steps: (count) => f.count(count, { one: 'βήμα', other: 'βήματα' }),
      hours: (count) => f.count(count, { one: 'ώρα', other: 'ώρες' }),
      times: (count) => f.count(count, { one: 'φορά', other: 'φορές' }),
      songs: (count) => f.count(count, { one: 'τραγούδι', other: 'τραγούδια' })
    },

    progress: {
      done: 'Έγινε',
      open: 'Πιο μετά',
      minutes: (minutes) => `${minutes}\u00a0λ.`,
      hours: (hours, minutes) => `${hours}\u00a0ώ.${minutes ? ` ${minutes}\u00a0λ.` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Αναίρεση',
      removed: 'Αφαιρέθηκε',
      keepsake: { title: (name) => `Ένα ενθύμιο: ${name}`, text: 'Είναι στο ράφι σου.' },
      keepsakes: { title: (count) => f.count(count, { one: '# νέο ενθύμιο', other: '# νέα ενθύμια' }), text: 'Είναι στο ράφι σου.' },
      mood: { title: 'Το σημείωσα, ευχαριστώ' },
      harvest: 'Ο στόχος επιτεύχθηκε',
      book: { title: 'Ακόμα ένα διαβασμένο', text: (title) => `Το «${title}» πήγε στα διαβασμένα.` },
      breath: { title: 'Ένα ήσυχο λεπτό' },
      checkIn: { title: 'Η εβδομάδα έκλεισε', text: 'Τα λέμε στην επόμενη.' },
      jotted: (count) => f.count(count, { one: 'Μπήκε στη θέση του', other: '# πράγματα μπήκαν στη θέση τους' }),
      photoStays: { title: 'Η φωτογραφία μένει μόνο σε αυτή τη συσκευή', text: 'Δεν υπάρχει άλλος χώρος για φωτογραφίες online.' },
      tooLong: { title: 'Πολύ μεγάλο για συγχρονισμό', text: 'Μένει μόνο σε αυτή τη συσκευή.' }
    }
  };
};
