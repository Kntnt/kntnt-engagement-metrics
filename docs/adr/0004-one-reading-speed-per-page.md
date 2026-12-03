# One reading speed per page, set by the site

The reading speed is one number per page, in letters per minute, set with a `data-` attribute. Without the attribute it is 1100. That is the English rate: Brysbaert (2019) measured 238 words per minute for non-fiction, at 4.6 letters per word. The value also fits Latin, Cyrillic and Greek script within about ±20 %, which is no more than the difference between readers.

Only letters and digits are counted, meaning grapheme clusters that begin with a letter or a digit. Spaces and punctuation are not, because the published rates are counted that way. 1100 letters per minute is the same pace as the 1380 characters per minute, spaces included, that 1.x used.

The README carries a table of typical rates per script, with sources (Brysbaert 2019, MECO 2022–2025, Kobayashi & Kawashima 2018), and says where reliable figures are missing, for example for Hindi and Thai.

## Considered options

- **Detecting the script of each element and choosing a default rate per script.** Rejected as more code than the rare page that mixes scripts justifies. A site that is not in Latin, Cyrillic or Greek script sets its rate from the README's table.
