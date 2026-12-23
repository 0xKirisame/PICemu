// Clean-room CEN318 LCD/keypad support code used by the browser compiler when the user's
// main.c does not include the lab's lcd.c / keypad.c files. It talks to the virtual LCD and
// keypad bench parts using the same PIC24 pins as the lab board.

export const CEN318_STUB_HELPERS = `
static void __stub_lcd_delay(void) {
  volatile unsigned int i;
  for (i = 0; i < 24; i++) { }
}
static uint8 __stub_scan_key(void) {
  uint8 r, k;
  _TRISB8 = 1; _TRISB9 = 1; _TRISB10 = 1; _TRISB11 = 1;
  _LATA1 = 0; _LATA4 = 1; _LATA2 = 1;
  Nop(); Nop(); Nop();
  r = (PORTB >> 8) & 0x0f;
  if (r != 0x0f) {
    k = 0xff;
    switch (r) {
      case 0xE: k = 1; break;
      case 0xD: k = 4; break;
      case 0xB: k = 7; break;
      case 0x7: k = ESC; break;
    }
    _LATA1 = 1; _LATA4 = 1; _LATA2 = 1;
    return k;
  }
  _LATA1 = 1; _LATA4 = 0; _LATA2 = 1;
  Nop(); Nop(); Nop();
  r = (PORTB >> 8) & 0x0f;
  if (r != 0x0f) {
    k = 0xff;
    switch (r) {
      case 0xE: k = 2; break;
      case 0xD: k = 5; break;
      case 0xB: k = 8; break;
      case 0x7: k = 0; break;
    }
    _LATA1 = 1; _LATA4 = 1; _LATA2 = 1;
    return k;
  }
  _LATA1 = 1; _LATA4 = 1; _LATA2 = 0;
  Nop(); Nop(); Nop();
  r = (PORTB >> 8) & 0x0f;
  if (r != 0x0f) {
    k = 0xff;
    switch (r) {
      case 0xE: k = 3; break;
      case 0xD: k = 6; break;
      case 0xB: k = 9; break;
      case 0x7: k = ENTER; break;
    }
    _LATA1 = 1; _LATA4 = 1; _LATA2 = 1;
    return k;
  }
  _LATA1 = 1; _LATA4 = 1; _LATA2 = 1;
  return 0xff;
}
`;

export const CEN318_STUB_FUNCTIONS = [
  ['init_LCD', `
void init_LCD(void) {
  _TRISA1 = 0; _PCFG1 = 1; _ODCA1 = 0;
  ODCB = (ODCB & 0xFF1F) | 0xFF00;
  TRISB = TRISB & 0xFF1F;
  LCD_E = 0; LCD_RW = 0; LCD_RS = 0;
  _LATA1 = 0; _LATA1 = 1;
  write_cycle(0, 0x38);
  write_cycle(0, 0x08);
  write_cycle(0, 0x01);
  write_cycle(0, 0x06);
  write_cycle(0, 0x0C);
}`],
  ['clear_LCD', `
void clear_LCD(void) { write_command(0x01); }`],
  ['gotoxy', `
void gotoxy(uint8 x, uint8 y) {
  uint8 cmd;
  cmd = 0x80 | x;
  if (y == 1) cmd = cmd | 0x40;
  write_command(cmd);
}`],
  ['print_char', `
void print_char(uint8 c) { write_cycle(1, c); }`],
  ['write_command', `
void write_command(uint8 c) { write_cycle(0, c); }`],
  ['print_string_xy', `
void print_string_xy(char *str, uint8 x, uint8 y) {
  uint8 i;
  gotoxy(x, y);
  i = 0;
  while (str[i] != 0) { print_char((uint8)str[i]); i++; }
}`],
  ['print_string', `
void print_string(char *str) {
  uint8 i;
  i = 0;
  while (str[i] != 0) { print_char((uint8)str[i]); i++; }
}`],
  ['print_byte_decimal_xy', `
void print_byte_decimal_xy(uint8 n, uint8 x, uint8 y) {
  uint8 d10, d1, ch;
  gotoxy(x, y);
  if (n < 100) print_char('0');
  d10 = (uint8)(n / 10);
  ch = (uint8)(d10 + '0');
  print_char(ch);
  d1 = (uint8)(n - d10 * 10);
  ch = (uint8)(d1 + '0');
  print_char(ch);
}`],
  ['print_byte_decimal2_xy', `
void print_byte_decimal2_xy(uint8 n, uint8 x, uint8 y) {
  uint8 d10, d1, ch;
  gotoxy(x, y);
  d10 = (uint8)(n / 10);
  ch = (uint8)(d10 + '0');
  print_char(ch);
  d1 = (uint8)(n - d10 * 10);
  ch = (uint8)(d1 + '0');
  print_char(ch);
}`],
  ['print_byte_hex_xy', `
void print_byte_hex_xy(uint8 n, uint8 x, uint8 y) {
  uint8 i, j;
  gotoxy(x, y);
  for (i = 0; i < 2; i++) {
    j = (uint8)(n >> 4);
    if (j > 9) j = (uint8)(j + 'A' - 10); else j = (uint8)(j + '0');
    print_char(j);
    n = (uint8)(n << 4);
  }
}`],
  ['print_word_hex_xy', `
void print_word_hex_xy(uint16 n, uint8 x, uint8 y) {
  uint8 i, j;
  gotoxy(x, y);
  for (i = 0; i < 4; i++) {
    j = (uint8)(n >> 12);
    if (j > 9) j = (uint8)(j + 'A' - 10); else j = (uint8)(j + '0');
    print_char(j);
    n = (uint16)(n << 4);
  }
}`],
  ['read_cycle', `
uint8 read_cycle(uint8 rs) {
  uint8 temp;
  LCD_RS = rs;
  LCD_RW = 1;
  TRISB = TRISB | 0xFF00;
  LCD_E = 1;
  __stub_lcd_delay();
  temp = (uint8)(PORTB >> 8);
  LCD_E = 0;
  return temp;
}`],
  ['write_cycle', `
void write_cycle(uint8 rs, uint8 d) {
  TRISB = TRISB & 0x00FF;
  LCD_RS = rs;
  LCD_RW = 0;
  LATB = (LATB & 0x00FF) | ((uint16)d << 8);
  LCD_E = 1;
  __stub_lcd_delay();
  LCD_E = 0;
  __stub_lcd_delay();
}`],
  ['init_keypad', `
static uint8 __stub_key_ready = 0;
static uint8 __stub_key_val = 0xff;
static uint8 __stub_key_held = 0;
void init_keypad(void) {
  __stub_key_ready = 0; __stub_key_val = 0xff; __stub_key_held = 0;
  _TRISA1 = 0; _TRISA2 = 0; _TRISA4 = 0;
  _ODCA1 = 1; _ODCA2 = 1; _ODCA4 = 1;
  _LATA1 = 1; _LATA2 = 1; _LATA4 = 1;
  _TRISB8 = 1; _TRISB9 = 1; _TRISB10 = 1; _TRISB11 = 1;
  _CN15PUE = 1;
  CNPU2 = CNPU2 | 0x0061;
}`],
  ['key_pressed', `
uint8 key_pressed(void) {
  uint8 k;
  k = __stub_scan_key();
  if (k != 0xff) {
    if (!__stub_key_held) { __stub_key_held = 1; __stub_key_ready = 1; __stub_key_val = k; }
  } else {
    __stub_key_held = 0;
  }
  return __stub_key_ready;
}`],
  ['read_key', `
uint8 read_key(void) {
  if (__stub_key_ready) { __stub_key_ready = 0; return __stub_key_val; }
  return 0xff;
}`],
];
