/*
 * PIC24 Lab - I2C EEPROM Boot Logger (24LC256)
 *
 * Lab bench:
 *   I2C1 SCL -> RB6 (ASCL1, pin 15) and SDA -> RB5 (ASDA1, pin 14)   [ALTI2C = ON]
 *   UART1 TX -> RP14 (RB14, pin 25), RX -> RP15 (RB15, pin 26)
 *
 * On every reset the firmware increments a 16-bit boot counter stored at 0x0000
 * of the 24LC256, writes a "PIC!" signature at 0x0010, and keeps a small log at
 * 0x0020..0x0027. Open the EEPROM tab to see the bytes appear.
 */
#include <xc.h>

#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
#pragma config JTAGEN = OFF
#pragma config POSCMD = NONE
#pragma config IESO = OFF
#pragma config FCKSM = CSDCMD
#pragma config OSCIOFNC = OFF
#pragma config ALTI2C = ON

static void uart_puts(const char *s)
{
    while (*s) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)*s++;
    }
}

static void uart_hex(unsigned char v)
{
    static const char h[] = "0123456789ABCDEF";
    while (U1STAbits.UTXBF) { }
    U1TXREG = (unsigned char)h[v >> 4];
    while (U1STAbits.UTXBF) { }
    U1TXREG = (unsigned char)h[v & 0x0F];
}

static void uart_dec(unsigned int v)
{
    char b[6]; int i = 0;
    if (v == 0) b[i++] = '0';
    while (v) { b[i++] = (char)('0' + (v % 10)); v /= 10; }
    while (i) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)b[--i];
    }
}

static void i2c_start(void)   { I2C1CONbits.SEN = 1;   while (I2C1CONbits.SEN) { } }
static void i2c_restart(void) { I2C1CONbits.RSEN = 1;  while (I2C1CONbits.RSEN) { } }
static void i2c_stop(void)    { I2C1CONbits.PEN = 1;   while (I2C1CONbits.PEN) { } }
static void i2c_write(unsigned char b) { I2C1TRN = b; while (I2C1STATbits.TRSTAT) { } }

static void ee_write(unsigned int addr, unsigned char value)
{
    i2c_start();
    i2c_write(0xA0);                       /* 24LC256 control byte: write */
    i2c_write((unsigned char)(addr >> 8));
    i2c_write((unsigned char)(addr & 0xFF));
    i2c_write(value);
    i2c_stop();
}

static unsigned char ee_read(unsigned int addr)
{
    unsigned char v;
    i2c_start();
    i2c_write(0xA0);
    i2c_write((unsigned char)(addr >> 8));
    i2c_write((unsigned char)(addr & 0xFF));
    i2c_restart();
    i2c_write(0xA1);                       /* 24LC256 control byte: read */
    I2C1CONbits.RCEN = 1;  while (I2C1CONbits.RCEN) { }
    while (!I2C1STATbits.RBF) { }
    v = (unsigned char)I2C1RCV;
    I2C1CONbits.ACKDT = 1;                 /* NACK after the single byte */
    I2C1CONbits.ACKEN = 1; while (I2C1CONbits.ACKEN) { }
    i2c_stop();
    return v;
}

int main(void)
{
    static const unsigned char sig[4] = { 'P', 'I', 'C', '!' };
    unsigned int raw, boot, readback;
    unsigned char i, s;

    AD1PCFGL = 0x1E3F;

    __builtin_write_OSCCONL(OSCCON & 0xBF);
    RPOR7bits.RP14R = 3;                   /* U1TX -> RP14 */
    RPINR18bits.U1RXR = 15;                /* U1RX <- RP15 */
    __builtin_write_OSCCONL(OSCCON | 0x40);

    U1BRG = 49;
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    I2C1BRG = 114;                         /* ~100 kHz at Fcy = 23.03 MIPS */
    I2C1CON = 0x8000;
    I2C1CONbits.I2CEN = 1;

    uart_puts("\r\nI2C EEPROM boot logger (24LC256 @ 0x50)\r\n");

    raw = ((unsigned int)ee_read(0x0000) << 8) | ee_read(0x0001);
    if (raw == 0xFFFF) boot = 1;
    else { boot = (raw + 1) & 0xFFFF; if (boot == 0) boot = 1; }

    ee_write(0x0000, (unsigned char)(boot >> 8));
    ee_write(0x0001, (unsigned char)(boot & 0xFF));
    readback = ((unsigned int)ee_read(0x0000) << 8) | ee_read(0x0001);

    uart_puts("boot counter = ");
    uart_dec(readback);
    uart_puts("  (0x");
    uart_hex((unsigned char)(readback >> 8));
    uart_hex((unsigned char)readback);
    uart_puts(")\r\n");

    s = 1;
    for (i = 0; i < 4; i++) if (ee_read(0x0010 + i) != sig[i]) s = 0;
    if (!s) {
        for (i = 0; i < 4; i++) ee_write(0x0010 + i, sig[i]);
        uart_puts("signature written at 0x0010: 50 49 43 21 (\"PIC!\")\r\n");
    } else {
        uart_puts("signature at 0x0010 verified: 50 49 43 21 (\"PIC!\")\r\n");
    }

    ee_write(0x0020 + (boot & 0x07), (unsigned char)boot);
    uart_puts("log byte at 0x00");
    uart_hex((unsigned char)(0x20 + (boot & 0x07)));
    uart_puts(" = 0x");
    uart_hex((unsigned char)boot);
    uart_puts("\r\nPress Reset to increment the counter again.\r\n");

    for (;;) { }
}
