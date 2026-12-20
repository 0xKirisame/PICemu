/*
 * PIC24 Lab - UART Command Console
 *
 * Lab bench:
 *   UART1 TX -> RP14 (RB14, pin 25)
 *   UART1 RX <- RP15 (RB15, pin 26)
 *   LED D0   <- RB0
 *
 * Open the Serial tab, type a command and press Enter:
 *   help | on | off | status
 * The receive interrupt echoes characters as you type.
 */
#include <xc.h>

#pragma config FNOSC = FRCPLL
#pragma config FWDTEN = OFF
#pragma config JTAGEN = OFF
#pragma config POSCMD = NONE
#pragma config IESO = OFF
#pragma config FCKSM = CSDCMD
#pragma config OSCIOFNC = OFF

#define RXBUF_SIZE 40
static volatile char rxbuf[RXBUF_SIZE];
static volatile unsigned char rxlen = 0;
static volatile unsigned char line_ready = 0;

static void uart_putc(char c)
{
    while (U1STAbits.UTXBF) { }
    U1TXREG = (unsigned char)c;
}

static void uart_puts(const char *s)
{
    while (*s) uart_putc(*s++);
}

static void uart_hex(unsigned char v)
{
    static const char hex[] = "0123456789ABCDEF";
    uart_putc(hex[v >> 4]);
    uart_putc(hex[v & 0x0F]);
}

static int streq(const char *a, const char *b)
{
    while (*a && *a == *b) { a++; b++; }
    return *a == *b;
}

void __attribute__((interrupt, auto_psv)) _U1RXInterrupt(void)
{
    unsigned char c = (unsigned char)U1RXREG;
    IFS0bits.U1RXIF = 0;

    if (c == '\r' || c == '\n') {
        if (c == '\n' && rxlen == 0) return;       /* ignore the LF of CRLF */
        uart_puts("\r\n");
        if (rxlen > 0 && !line_ready) {
            rxbuf[rxlen] = '\0';
            line_ready = 1;
        }
    } else if (!line_ready && rxlen < RXBUF_SIZE - 1) {
        rxbuf[rxlen++] = (char)c;
        uart_putc((char)c);                        /* local echo */
    }
}

static void process_line(char *cmd)
{
    if (streq(cmd, "help")) {
        uart_puts("Commands: help | on | off | status\r\n");
    } else if (streq(cmd, "on")) {
        LATBbits.LATB0 = 1;
        uart_puts("LED D0 (RB0) is ON\r\n");
    } else if (streq(cmd, "off")) {
        LATBbits.LATB0 = 0;
        uart_puts("LED D0 (RB0) is OFF\r\n");
    } else if (streq(cmd, "status")) {
        uart_puts("LEDs = 0x");
        uart_hex((unsigned char)(LATB & 0x00FF));
        uart_puts("\r\n");
    } else if (cmd[0] == '\0') {
        uart_puts("(empty)\r\n");
    } else {
        uart_puts("Unknown command: ");
        uart_puts(cmd);
        uart_puts("\r\nType 'help' for the command list.\r\n");
    }
}

int main(void)
{
    unsigned char i, n;
    char cmd[RXBUF_SIZE];

    AD1PCFGL = 0x1E3F;

    __builtin_write_OSCCONL(OSCCON & 0xBF);
    RPOR7bits.RP14R = 3;            /* U1TX -> RP14 */
    RPINR18bits.U1RXR = 15;         /* U1RX <- RP15 */
    __builtin_write_OSCCONL(OSCCON | 0x40);

    TRISBbits.TRISB0 = 0;           /* LED D0 */
    LATBbits.LATB0 = 0;

    U1BRG = 49;
    U1MODE = 0x0000;
    U1MODEbits.BRGH = 1;
    U1MODEbits.UARTEN = 1;
    U1STAbits.UTXEN = 1;

    IFS0bits.U1RXIF = 0;
    IEC0bits.U1RXIE = 1;

    uart_puts("\r\nPIC24 Lab UART console\r\n");
    uart_puts("Type 'help' and press Enter.\r\n> ");

    for (;;) {
        if (line_ready) {
            IEC0bits.U1RXIE = 0;            /* keep the buffer stable while parsing */
            n = rxlen;
            for (i = 0; i < n; i++) cmd[i] = rxbuf[i];
            cmd[n] = '\0';
            rxlen = 0;
            line_ready = 0;
            process_line(cmd);
            uart_puts("> ");
            IEC0bits.U1RXIE = 1;
        }
    }
}
