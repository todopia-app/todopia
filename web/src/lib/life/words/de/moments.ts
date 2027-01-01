import type { MomentTexts } from '../en/moments';
import type { FormatsIn } from '../planned';

export const moments = (f: FormatsIn<'de'>): MomentTexts => {
  return {

    keepsakes: {
      'full-valley': { name: 'Das ganze Tal', how: 'Alle Gewohnheiten an einem Tag, mindestens drei' },
      daydreamer: { name: 'Tagtraum', how: 'Häng fünf Dinge an die Pinnwand' },
      'eyes-open': { name: 'Augen auf', how: 'Schreib zehn Ausgaben auf' },
      'quiet-wallet': { name: 'Stiller Geldbeutel', how: 'Drei stille Tage am Stück' },
      'first-pot': { name: 'Erste Blume', how: 'Erledige deine erste Gewohnheit' },
      uphill: { name: 'Bergauf', how: 'Schaff bei einem Ziel die Hälfte' },
      'off-the-list': { name: 'Abgehakt', how: 'Erledige zehn Aufgaben' },
      'soft-heart': { name: 'Weiches Herz', how: 'Sag an sieben Tagen im Tagebuch Danke' },
      'long-letters': { name: 'Langer Brief', how: 'Schreib 150 Wörter an einem Tag' },
      'inky-fingers': { name: 'Tintenfinger', how: 'Schreib an fünf Tagen Tagebuch' },
      'slow-breath': { name: 'Langer Atem', how: 'Atme zehnmal eine Minute durch' },
      'last-page': { name: 'Letzte Seite', how: 'Lies ein Buch aus' },
      bookish: { name: 'Bücherwurm', how: 'Lies acht Bücher aus' },
      'morning-person': { name: 'Früher Vogel', how: 'Eine Morgengewohnheit vor neun' },
      'eight-glasses': { name: 'Acht Gläser', how: 'Trink acht Gläser an einem Tag' },
      'three-weeks': { name: 'Drei Wochen', how: '21 Tage am Stück' },
      'a-hundred': { name: 'Hundert', how: '100 Tage am Stück' },
      'full-shelf': { name: 'Volles Regal', how: 'Lies 24 Bücher aus' },
      harvest: { name: 'Am Ziel', how: 'Erreiche ein Ziel' }
    },

    units: {
      pages: (count) => f.count(count, { one: 'Seite', other: 'Seiten' }),
      glasses: (count) => f.count(count, { one: 'Glas', other: 'Gläser' }),
      steps: (count) => f.count(count, { one: 'Schritt', other: 'Schritte' }),
      hours: (count) => f.count(count, { one: 'Stunde', other: 'Stunden' }),
      times: () => 'Mal',
      songs: (count) => f.count(count, { one: 'Lied', other: 'Lieder' })
    },

    progress: {
      done: 'Geschafft',
      open: 'Kommt noch',
      minutes: (minutes) => `${minutes}\u00a0Min.`,
      hours: (hours, minutes) => `${hours}\u00a0Std.${minutes ? ` ${minutes}\u00a0Min.` : ''}`,
      share: (done, all) => `${done} / ${all}`
    },

    toasts: {
      undo: 'Rückgängig',
      removed: 'Entfernt',
      keepsake: { title: (name) => `Ein Andenken: ${name}`, text: 'Es liegt bei deinen Andenken.' },
      keepsakes: { title: (count) => f.count(count, { one: '# neues Andenken', other: '# neue Andenken' }), text: 'Sie liegen bei deinen Andenken.' },
      mood: { title: 'Notiert, danke dir' },
      harvest: 'Ziel erreicht',
      book: { title: 'Zu Ende gelesen', text: (title) => `„${title}“ steht jetzt bei den gelesenen Büchern.` },
      breath: { title: 'Eine ruhige Minute' },
      checkIn: { title: 'Die Woche ist rund', text: 'Auf in die neue.' },
      jotted: (count) => f.count(count, { one: 'Liegt am richtigen Platz', other: '# Dinge liegen am richtigen Platz' }),
      photoStays: { title: 'Das Foto bleibt nur auf diesem Gerät', text: 'Online ist kein Platz mehr für Fotos.' },
      tooLong: { title: 'Zu lang zum Synchronisieren', text: 'Der Eintrag bleibt nur auf diesem Gerät.' }
    }
  };
};
