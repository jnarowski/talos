export type Quote = { text: string; author: string };
export type Rotation = "daily" | "hourly";

/**
 * The starting list: being present, doing one thing at a time, and zen, stoic and mindful writing.
 * Chosen for being traceable to a specific work; popular misattributions are left out on purpose.
 * Each quote widget can replace these with its own list.
 */
export const QUOTES: Quote[] = [
  { text: "Confine yourself to the present.", author: "Marcus Aurelius" },
  { text: "You must live in the present, launch yourself on every wave, find your eternity in each moment.", author: "Henry David Thoreau" },
  { text: "Be here now.", author: "Ram Dass" },
  { text: "Begin at once to live, and count each separate day as a separate life.", author: "Seneca" },
  { text: "How we spend our days is, of course, how we spend our lives.", author: "Annie Dillard" },
  { text: "There is time enough for everything in the course of the day, if you do but one thing at once; but there is not time enough in the year, if you will do two things at a time.", author: "Lord Chesterfield" },
  { text: "Forever is composed of nows.", author: "Emily Dickinson" },
  { text: "Attention is the rarest and purest form of generosity.", author: "Simone Weil" },
  { text: "Every day is a good day.", author: "Yunmen" },
  { text: "If you seek tranquility, do less.", author: "Marcus Aurelius" },
  { text: "Instructions for living a life: Pay attention. Be astonished. Tell about it.", author: "Mary Oliver" },
  { text: "Life can be found only in the present moment.", author: "Thich Nhat Hanh" },
  { text: "Just take it bird by bird.", author: "Anne Lamott" },
  { text: "Happiness, not in another place but this place, not for another hour, but this hour.", author: "Walt Whitman" },
  { text: "The whole future lies in uncertainty: live immediately.", author: "Seneca" },
  { text: "Only that day dawns to which we are awake.", author: "Henry David Thoreau" },
  { text: "I urge you to please notice when you are happy, and exclaim or murmur or think at some point, 'If this isn't nice, I don't know what is.'", author: "Kurt Vonnegut" },
  { text: "Remember then: there is only one time that is important: now!", author: "Leo Tolstoy" },
  { text: "Spend the afternoon. You can't take it with you.", author: "Annie Dillard" },
  { text: "Our grand business undoubtedly is, not to see what lies dimly at a distance, but to do what lies clearly at hand.", author: "Thomas Carlyle" },
  { text: "You can't stop the waves, but you can learn to surf.", author: "Jon Kabat-Zinn" },
  { text: "Do not disturb yourself by thinking of the whole of your life.", author: "Marcus Aurelius" },
  { text: "Write it on your heart that every day is the best day in the year.", author: "Ralph Waldo Emerson" },
  { text: "Quick now, here, now, always.", author: "T.S. Eliot" },
  { text: "To be everywhere is to be nowhere.", author: "Seneca" },
  { text: "Attention is the beginning of devotion.", author: "Mary Oliver" },
  { text: "There are two ways to wash the dishes. The first is to wash the dishes in order to have clean dishes and the second is to wash the dishes in order to wash the dishes.", author: "Thich Nhat Hanh" },
  { text: "I love a broad margin to my life.", author: "Henry David Thoreau" },
  { text: "Live in day-tight compartments.", author: "William Osler" },
  { text: "Hold Infinity in the palm of your hand, and Eternity in an hour.", author: "William Blake" },
  { text: "Realize deeply that the present moment is all you ever have.", author: "Eckhart Tolle" },
  { text: "While we are postponing, life speeds by.", author: "Seneca" },
  { text: "No need to hurry. No need to sparkle. No need to be anybody but oneself.", author: "Virginia Woolf" },
  { text: "The moment one gives close attention to anything, even a blade of grass, it becomes a mysterious, awesome, indescribably magnificent world in itself.", author: "Henry Miller" },
  { text: "Very little is needed to make a happy life.", author: "Marcus Aurelius" },
  { text: "I loafe and invite my soul.", author: "Walt Whitman" },
  { text: "Nothing is worth more than this day.", author: "Johann Wolfgang von Goethe" },
  { text: "When you do something, you should burn yourself completely, like a good bonfire, leaving no trace of yourself.", author: "Shunryu Suzuki" },
  { text: "Time is but the stream I go a-fishing in.", author: "Henry David Thoreau" },
  { text: "Tell me, what is it you plan to do with your one wild and precious life?", author: "Mary Oliver" },
  { text: "We suffer more often in imagination than in reality.", author: "Seneca" },
  { text: "Be joyful though you have considered all the facts.", author: "Wendell Berry" },
  { text: "The meaning of life is just to be alive.", author: "Alan Watts" },
  { text: "Drink your tea slowly and reverently, as if it is the axis on which the world earth revolves.", author: "Thich Nhat Hanh" },
  { text: "Wherever you go, there you are.", author: "Jon Kabat-Zinn" },
  { text: "Live the questions now.", author: "Rainer Maria Rilke" },
  { text: "If you can spend a perfectly useless afternoon in a perfectly useless manner, you have learned how to live.", author: "Lin Yutang" },
  { text: "Do every act of your life as though it were the last.", author: "Marcus Aurelius" },
  { text: "These roses under my window make no reference to former roses or to better ones; they are for what they are.", author: "Ralph Waldo Emerson" },
  { text: "Seize the day, trusting as little as possible in tomorrow.", author: "Horace" },
  { text: "I come into the peace of wild things.", author: "Wendell Berry" },
  { text: "Our life is frittered away by detail. Simplify, simplify.", author: "Henry David Thoreau" },
  { text: "Life is long if you know how to use it.", author: "Seneca" },
  { text: "A journey of a thousand miles begins beneath one's feet.", author: "Lao Tzu" },
  { text: "Don't demand that things happen as you wish, but wish that they happen as they do happen, and you will go on well.", author: "Epictetus" },
  { text: "It is not that we have a short time to live, but that we waste a lot of it.", author: "Seneca" },
  { text: "You could leave life right now. Let that determine what you do and say and think.", author: "Marcus Aurelius" },
  { text: "The impediment to action advances action. What stands in the way becomes the way.", author: "Marcus Aurelius" },
  { text: "Waste no more time arguing about what a good man should be. Be one.", author: "Marcus Aurelius" },
  { text: "Some things are in our control and others not.", author: "Epictetus" },
  { text: "People are not disturbed by things, but by the views they take of them.", author: "Epictetus" },
  { text: "Before enlightenment, chop wood, carry water. After enlightenment, chop wood, carry water.", author: "Zen proverb" },
  { text: "In the beginner's mind there are many possibilities, but in the expert's there are few.", author: "Shunryu Suzuki" },
  { text: "Sitting quietly, doing nothing, spring comes, and the grass grows by itself.", author: "Zenrin Kushu" },
  { text: "The temple bell stops but I still hear the sound coming out of the flowers.", author: "Matsuo Bashō" },
  { text: "Nothing in the cry of cicadas suggests they are about to die.", author: "Matsuo Bashō" },
  { text: "To study the Way is to study the self. To study the self is to forget the self.", author: "Dōgen" },
  { text: "Do not seek the truth; only cease to cherish opinions.", author: "Sengcan" },
  { text: "Feelings come and go like clouds in a windy sky. Conscious breathing is my anchor.", author: "Thich Nhat Hanh" },
  { text: "The present moment is filled with joy and happiness. If you are attentive, you will see it.", author: "Thich Nhat Hanh" },
  { text: "Smile, breathe and go slowly.", author: "Thich Nhat Hanh" },
  { text: "The most precious gift we can offer others is our presence.", author: "Thich Nhat Hanh" },
  { text: "Mindfulness means paying attention in a particular way: on purpose, in the present moment, and nonjudgmentally.", author: "Jon Kabat-Zinn" },
  { text: "Nothing ever goes away until it has taught us what we need to know.", author: "Pema Chödrön" },
  { text: "The boundary to what we can accept is the boundary to our freedom.", author: "Tara Brach" },
  { text: "The curious paradox is that when I accept myself just as I am, then I can change.", author: "Carl Rogers" },
  { text: "Being alive is just happenstance, and not one more day of it is guaranteed.", author: "Oliver Burkeman" },
  { text: "The real measure of any time management technique is whether or not it helps you neglect the right things.", author: "Oliver Burkeman" },
  { text: "Let your impossible standards crash to the ground. Then pick a few meaningful tasks from the rubble and get started on them today.", author: "Oliver Burkeman" },
  { text: "Your experience of being alive consists of nothing other than the sum of everything to which you pay attention.", author: "Oliver Burkeman" },
  { text: "At the end of your life, looking back, whatever compelled your attention from moment to moment is simply what your life will have been.", author: "Oliver Burkeman" },
  { text: "In order to most fully inhabit the only life you ever get, you have to refrain from using every spare hour for personal growth.", author: "Oliver Burkeman" },
  { text: "We've been granted the mental capacities to make almost infinitely ambitious plans, yet practically no time at all to put them into action.", author: "Oliver Burkeman" },
  { text: "Any finite life—even the best one you could possibly imagine—is therefore a matter of ceaselessly waving goodbye to possibility.", author: "Oliver Burkeman" },
];

/** Gemini-generated paintings. Keep the count a power of two, which `pickDaily` relies on to vary each quote's landscape. */
export const LANDSCAPES = Object.values(
  import.meta.glob<string>("../assets/landscapes/*.jpg", { eager: true, import: "default" }),
);

/** A counter that ticks at each local day (or hour) boundary, the same in every window and across restarts. */
export function rotationStep(now: Date, rotation: Rotation): number {
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000;
  return rotation === "hourly" ? day * 24 + now.getHours() : day;
}

const SEPARATOR = " — ";

/** The quote list as editable lines: "text — author". */
export const QUOTE_LINES = QUOTES.map((q) => `${q.text}${SEPARATOR}${q.author}`);

/** Read a widget's saved lines; the author is optional. Nothing saved means the starting list. */
export function parseQuotes(lines: unknown): Quote[] {
  if (!Array.isArray(lines) || lines.length === 0) return QUOTES;
  return lines.map((line: string) => {
    const at = line.lastIndexOf(SEPARATOR);
    return at < 0 ? { text: line, author: "" } : { text: line.slice(0, at), author: line.slice(at + SEPARATOR.length) };
  });
}

export function pickDaily(step: number, quotes: Quote[] = QUOTES): { quote: Quote; landscape: string } {
  // An even list shares a factor with the landscapes, so shift them each pass or quotes would keep repeating the same few.
  const shift = quotes.length % 2 === 0 ? Math.floor(step / quotes.length) : 0;
  return { quote: quotes[step % quotes.length], landscape: LANDSCAPES[(step + shift) % LANDSCAPES.length] };
}
