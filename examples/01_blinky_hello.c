/*
 * PIC24 Lab - Blinky & Hello, World
 * Target: PIC24HJ32GP202 (28-pin SPDIP)
 *
 * Lab bench:
 *   LEDs D0..D7  -> RB0..RB7 (active high)
 *   UART1 TX     -> RP14 / RB14 (pin 25), 115200 baud
 *   UART1 RX     -> RP15 / RB15 (pin 26)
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

static void uart_putdec(unsigned int v)
{
    char buf[6];
    int i = 0;
    if (v == 0) {
        buf[i++] = '0';
    } else {
        while (v) {
            buf[i++] = (char)('0' + (v % 10));
            v /= 10;
        }
    }
    while (i) {
        while (U1STAbits.UTXBF) { }
        U1TXREG = (unsigned char)buf[--i];
    }
}

int main(void)
{
    unsigned int step = 0;
    unsigned char led = 0x01;
    volatile unsigned long delay;

    AD1PCFGL = 0x1E3F;              /* all analog pins digital for this demo */

    __builtin_write_OSCCONL(OSCCON & 0xBF);   /* unlock PPS */
    RPOR7bits.RP14R = 3;            /* U1TX -> RP14 (RB14, pin 25) */
    RPINR18bits.U1RXR = 15;         /* U1RX <- RP15 (RB15, pin 26) */
    __builtin_write_OSCCONL(OSCCON | 0x40);   /* lock PPS */

    TRISB &= 0xFF00;                /* RB0..RB7 -> LEDs D0..D7 */
    LATB &= 0xFF00;

    U1BRG = 49;                     /* ~115200 baud at 23.03 MIPS, BRGH=1 */
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    uart_puts("PIC24 Lab ready!\r\n");
    uart_puts("PIC24HJ32GP202 @ 23 MIPS, FRC + PLL\r\n");

    for (;;) {
        LATB = (LATB & 0xFF00) | led;
        uart_puts("chaser step ");
        uart_putdec(step);
        uart_puts("\r\n");
        step++;
        led = (unsigned char)((led << 1) | (led >> 7));
        for (delay = 0; delay < 500000; delay++) { }
    }
}
