// Top-down car outline used for marking damage, in the valet app (SVG) and on the PDF.
// Coordinate space: 200 wide x 400 tall, front of the car at the top, driver side on the left.
module.exports = {
  width: 200,
  height: 400,
  paths: [
    // body
    'M60 18 Q100 4 140 18 Q170 28 171 70 L172 330 Q171 376 140 388 Q100 398 60 388 Q29 376 28 330 L29 70 Q30 28 60 18 Z',
    // hood + trunk lines
    'M44 64 Q100 52 156 64',
    'M44 338 Q100 350 156 338',
    // windshield, roof, rear window
    'M48 118 Q100 98 152 118 L142 160 Q100 150 58 160 Z',
    'M58 166 Q100 157 142 166 L142 254 Q100 262 58 254 Z',
    'M58 262 Q100 270 142 262 L150 300 Q100 318 50 300 Z',
    // door seams
    'M29 208 L52 208', 'M148 208 L171 208',
    // mirrors
    'M30 124 L14 118 L14 134 L30 138 Z', 'M170 124 L186 118 L186 134 L170 138 Z',
    // wheels
    'M14 78 L28 78 L28 126 L14 126 Z', 'M172 78 L186 78 L186 126 L172 126 Z',
    'M14 274 L28 274 L28 322 L14 322 Z', 'M172 274 L186 274 L186 322 L172 322 Z',
    // headlights + taillights
    'M48 30 Q58 24 70 22', 'M152 30 Q142 24 130 22',
    'M48 376 Q58 382 70 384', 'M152 376 Q142 382 130 384',
  ],
  labels: [
    { text: 'FRONT', x: 100, y: -6 },
    { text: 'REAR', x: 100, y: 414 },
    { text: 'DRIVER', x: -16, y: 200, rotate: -90 },
    { text: 'PASSENGER', x: 216, y: 200, rotate: 90 },
  ],
};
