/*
 * PIC24 Lab - SPI EEPROM Temperature Logger (25LC256 + TC1047A)
 *
 * Lab bench:
 *   CS   -> RB12 (pin 23)
 *   SCK1 -> RP13 / RB13 (pin 24)
 *   SDO1 -> RP14 / RB14 (pin 25)
 *   SDI1 <- RP15 / RB15 (pin 26)
 *   Temperature sensor -> AN1 / RA1 (0.5 V + 10 mV/degC)
 *   UART1 TX -> RP4 (RB4), RX <- RP5 (RB5)   [for the demo printout]
 *   LED D0 <- RB0: ON when the read-back matches what was written
 */
#include <xc.h>

#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
#pragma config JTAGEN = OFF
#pragma config POSCMD = NONE
#pragma config IESO = OFF
#pragma config FCKSM = CSDCMD
#pragma config OSCIOFNC = OFF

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

static void uart_dec(int v)
{
    char b[8]; int i = 0; unsigned int u;
    if (v < 0) { while (U1STAbits.UTXBF) { } U1TXREG = '-'; u = (unsigned int)(-v); }
    else u = (unsigned int)v;
    if (u == 0) b[i++] = '0';
    while (u) { b[i++] = (char)('0' + (u % 10)); u /= 10; }
    while (i) { while (U1STAbits.UTXBF) { } U1TXREG = (unsigned char)b[--i]; }
}

static unsigned char spi_xfer(unsigned char b)
{
    SPI1BUF = b;
    while (!SPI1STATbits.SPIRBF) { }
    return (unsigned char)SPI1BUF;
}

static void spi_select(void)   { LATBbits.LATB12 = 0; }
static void spi_deselect(void) { LATBbits.LATB12 = 1; }

static void ee_write(unsigned int addr, const unsigned char *buf, unsigned int n)
{
    unsigned int i;
    volatile unsigned int settle;
    spi_select(); spi_xfer(0x06); spi_deselect();          /* WREN */
    spi_select();
    spi_xfer(0x02);                                         /* WRITE */
    spi_xfer((unsigned char)(addr >> 8));
    spi_xfer((unsigned char)(addr & 0xFF));
    for (i = 0; i < n; i++) spi_xfer(buf[i]);
    spi_deselect();
    for (settle = 0; settle < 2000; settle++) { }           /* tWC */
}

static void ee_read(unsigned int addr, unsigned char *buf, unsigned int n)
{
    unsigned int i;
    spi_select();
    spi_xfer(0x03);                                         /* READ */
    spi_xfer((unsigned char)(addr >> 8));
    spi_xfer((unsigned char)(addr & 0xFF));
    for (i = 0; i < n; i++) buf[i] = spi_xfer(0x00);
    spi_deselect();
}

static unsigned int adc_read_an1(void)
{
    volatile unsigned int settle;
    AD1CON1bits.SAMP = 1;
    for (settle = 0; settle < 12; settle++) { }
    AD1CON1bits.SAMP = 0;
    while (!AD1CON1bits.DONE) { }
    return ADC1BUF0 & 0x03FF;
}

int main(void)
{
    unsigned char out[8], in[8];
    unsigned int i, raw, mv, ok = 1;
    int tc;

    __builtin_write_OSCCONL(OSCCON & 0xBF);
    TRISBbits.TRISB12 = 0; LATBbits.LATB12 = 1;   /* EEPROM /CS idle high */
    RPOR6bits.RP13R = 8;                          /* SCK1OUT -> RP13 */
    RPOR7bits.RP14R = 7;                          /* SDO1 -> RP14 */
    RPINR20bits.SDI1R = 15;                       /* SDI1 <- RP15 */
    RPOR2bits.RP4R = 3;                           /* U1TX -> RP4 */
    RPINR18bits.U1RXR = 5;                        /* U1RX <- RP5 */
    __builtin_write_OSCCONL(OSCCON | 0x40);

    TRISBbits.TRISB0 = 0; LATBbits.LATB0 = 0;     /* verify LED */

    U1BRG = 49;
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    /* SPI1 master, 8-bit, CKP = 1, 4 cycles/bit */
    SPI1STAT = 0;
    SPI1CON1 = 0x0000;
    SPI1CON1bits.MSTEN = 1;
    SPI1CON1bits.CKP = 1;
    SPI1CON1bits.CKE = 1;
    SPI1CON1bits.SPRE = 7;                        /* secondary 1:1 */
    SPI1CON1bits.PPRE = 2;                        /* primary 4:1 */
    SPI1STATbits.SPIEN = 1;

    /* ADC: AN1 (temperature sensor), 10-bit, manual sample */
    AD1PCFGL = 0x1E3D;                            /* AN1 analog, everything else digital */
    AD1CON1 = 0x0000;
    AD1CON1bits.AD12B = 0;
    AD1CON1bits.FORM = 0;
    AD1CON1bits.SSRC = 0;
    AD1CON2 = 0x0000;
    AD1CON3 = 0x0002;
    AD1CHS0 = 0x0001;                             /* CH0SA = AN1 */
    AD1CON1bits.ADON = 1;

    uart_puts("\r\nSPI EEPROM temperature logger (25LC256 + TC1047A)\r\n");
    uart_puts("Move the Temperature slider (AN1) and press Reset to log again.\r\n");

    for (i = 0; i < 4; i++) {
        raw = adc_read_an1();
        mv = (unsigned int)(((unsigned long)raw * 3300UL) / 1023UL);
        tc = ((int)mv - 500) / 10;
        out[i * 2] = (unsigned char)(raw >> 8);
        out[i * 2 + 1] = (unsigned char)(raw & 0xFF);

        uart_puts("sample ");
        uart_dec((int)i);
        uart_puts(": temp = ");
        uart_dec(tc);
        uart_puts(" C, raw = ");
        uart_dec((int)raw);
        uart_puts("\r\n");
    }

    ee_write(0x0100, out, 8);
    ee_read(0x0100, in, 8);

    uart_puts("EEPROM[0x0100..0x0107] =");
    for (i = 0; i < 8; i++) {
        uart_puts(" ");
        uart_hex(in[i]);
        if (in[i] != out[i]) ok = 0;
    }
    uart_puts("\r\n");

    LATBbits.LATB0 = ok ? 1 : 0;
    uart_puts(ok ? "verify OK - LED D0 is ON\r\n" : "verify FAILED\r\n");

    for (;;) { }
}
