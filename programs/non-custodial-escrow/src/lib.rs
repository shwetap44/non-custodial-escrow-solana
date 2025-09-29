use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Transfer, transfer, TokenAccount, Token, CloseAccount, close_account};
use anchor_spl::associated_token::AssociatedToken;

declare_id!("7dBch1r4s9uDiXoQjsu7GXfH5knkqvbs9y2gY97S7bZy");

#[program]
pub mod non_custodial_escrow {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, x_amount: u64, y_amount: u64) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        escrow.bump = ctx.bumps.escrow;
        escrow.authority = ctx.accounts.seller.key();
        escrow.escrow_x_token = ctx.accounts.escrow_x_token.key();
        escrow.y_amount = y_amount;
        escrow.y_mint = ctx.accounts.y_mint.key();

        // Transfer tokens from seller to escrow - seller is the authority
        transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.seller_x_token.to_account_info(),
                    to: ctx.accounts.escrow_x_token.to_account_info(),
                    authority: ctx.accounts.seller.to_account_info(),
                },
            ),
            x_amount
        )?;
        Ok(())
    }

    pub fn accept(ctx: Context<Accept>) -> Result<()> {
        // transfer tokens from escrow_x_token -> buyer_x_token (escrow PDA signs)
        transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.escrow_x_token.to_account_info(),
                    to: ctx.accounts.buyer_x_token.to_account_info(),
                    authority: ctx.accounts.escrow.to_account_info(),
                },
                &[&[
                    b"escrow",
                    ctx.accounts.escrow.authority.as_ref(),
                    ctx.accounts.escrow.y_mint.as_ref(),
                    &[ctx.accounts.escrow.bump],
                ]],
            ),
            ctx.accounts.escrow_x_token.amount,
        )?;
    
        // transfer Y tokens from buyer_y_token -> seller_y_token (buyer signs)
        transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.buyer_y_token.to_account_info(),
                    to: ctx.accounts.seller_y_token.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            ctx.accounts.escrow.y_amount,
        )?;

        // 3) Close the escrow's X ATA (refund lamports to seller)
        close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account: ctx.accounts.escrow_x_token.to_account_info(),
                destination: ctx.accounts.seller.to_account_info(),
                authority: ctx.accounts.escrow.to_account_info(),
            },
            &[&[
                b"escrow",
                ctx.accounts.escrow.authority.as_ref(),
                ctx.accounts.escrow.y_mint.as_ref(),
                &[ctx.accounts.escrow.bump],
            ]],
        ))?;
    
        Ok(())
    }

    pub fn cancel(ctx: Context<Cancel>) -> Result<()> {
        let signer_seeds: &[&[u8]] = &[
            b"escrow",
            ctx.accounts.escrow.authority.as_ref(),
            ctx.accounts.escrow.y_mint.as_ref(),
            &[ctx.accounts.escrow.bump],
        ];
    
        // Refund X tokens to the seller
        transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.escrow_x_tokens.to_account_info(),
                    to: ctx.accounts.seller_x_token.to_account_info(),
                    authority: ctx.accounts.escrow.to_account_info(),
                },
                &[signer_seeds],
            ),
            ctx.accounts.escrow_x_tokens.amount,
        )?;
    
        // Close escrow’s X token account, lamports refunded to seller
        close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account: ctx.accounts.escrow_x_tokens.to_account_info(),
                destination: ctx.accounts.seller.to_account_info(),
                authority: ctx.accounts.escrow.to_account_info(),
            },
            &[signer_seeds],
        ))?;
    
        Ok(())
    }
    
    
}

#[account]
pub struct Escrow {
    pub authority: Pubkey,      // 32 bytes
    pub escrow_x_token: Pubkey, // 32 bytes
    pub bump: u8,               // 1 byte
    pub y_amount: u64,          // 8 bytes
    pub y_mint: Pubkey,         // 32 bytes
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    seller: Signer<'info>,

    #[account(
        mut, 
        constraint = seller_x_token.mint == x_mint.key(),
        constraint = seller_x_token.owner == seller.key()
    )]
    seller_x_token: Account<'info, TokenAccount>,

    x_mint: Account<'info, Mint>,
    y_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = seller,
        space = 8 + 105, // 8 discriminator + 105 for struct
        seeds = [b"escrow", seller.key().as_ref(), y_mint.key().as_ref()],
        bump
    )]
    pub escrow: Account<'info, Escrow>,

    #[account(
        init,
        payer = seller,
        associated_token::mint = x_mint,
        associated_token::authority = escrow,
    )]
    escrow_x_token: Account<'info, TokenAccount>,

    system_program: Program<'info, System>,
    token_program: Program<'info, Token>,
    associated_token_program: Program<'info, AssociatedToken>,
}

#[derive(Accounts)]
pub struct Accept<'info> {
    pub buyer: Signer<'info>,

    #[account(
        mut,
        close = seller,
        seeds = [b"escrow", escrow.authority.as_ref(), escrow.y_mint.as_ref()],
        bump = escrow.bump,
    )]
    pub escrow: Account<'info, Escrow>,

    #[account(mut, constraint = escrow_x_token.key() == escrow.escrow_x_token,)]
    escrow_x_token: Account<'info, TokenAccount>, //escrowed_x_token -> buyer_x_token

    #[account(
        mut, 
        constraint = seller_y_token.mint == escrow.y_mint.key()
    )]
    seller_y_token: Account<'info, TokenAccount>,

    #[account(
        mut, 
        constraint = buyer_x_token.mint == escrow_x_token.mint,
    )]
    buyer_x_token: Account<'info, TokenAccount>,

    #[account(
        mut, 
        constraint = buyer_y_token.mint == escrow.y_mint,
        constraint = buyer_y_token.owner == buyer.key()
    )]
    buyer_y_token: Account<'info, TokenAccount>,

    #[account(mut, address = escrow.authority)]
    pub seller: SystemAccount<'info>,

    token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Cancel<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
 
    #[account(
        mut,
        close = seller, constraint = escrow.authority == seller.key(),
        seeds=[b"escrow", seller.key().as_ref(), escrow.y_mint.as_ref()],
        bump = escrow.bump,
    )]
    escrow: Account<'info, Escrow>, 

    #[account(mut,constraint = escrow_x_tokens.key()==escrow.escrow_x_token)]
  
    pub escrow_x_tokens: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint=seller_x_token.mint==escrow_x_tokens.mint,
        constraint = seller_x_token.owner==seller.key()
    )]
    seller_x_token: Account<'info, TokenAccount>,
    token_program: Program<'info, Token>,
}